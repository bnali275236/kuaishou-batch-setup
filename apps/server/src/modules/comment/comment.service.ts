import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { MAPI_PATHS } from '@wkbd/shared';
import { MapiGateway } from '../../mapi/mapi.gateway';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 评论区维护（广告视频评论）。
 *
 * 平台能力与限制（2026-11-30 实测 618 账户）：
 * - list 返回 code 0，字段完整（reply_status / shield_status / shield_type / is_top_comment…）
 * - **只覆盖广告视频**（投放素材）的评论，账号主页自然流量视频拿不到
 * - 没有「删除评论」，只有「屏蔽」，且无取消屏蔽接口 —— 屏蔽是单向的
 * - 列表按单账户查询，多账户在服务层扇出后合并排序
 * - **我们发出的回复会作为二级评论出现在 list 里**（comment_author_id == photo_author_id）。
 *   平台对一级评论的 reply_status 会正确置为 2（已回复），但那条回复本身 reply_status 仍是 1，
 *   所以不过滤会把「未回复」数量刷高、还会出现「自己回复自己」的荒唐效果。列表统一剔除，
 *   楼中楼（tree）保留并打 isSelf 标记，用来回看我们说过什么。
 */

/**
 * 单账户单页最多取的评论数 —— **平台硬上限 100**：
 * 实测 page_size=200 不报错、直接返回 total_count=0（静默空结果），
 * 100 正常。这是很容易踩的坑，别调大。
 */
const PAGE_SIZE = 100;
/** 单账户最多翻几页（3 页 = 300 条，足够看最近评论；再多请缩小时间范围） */
const MAX_PAGES = 3;
/** 批量回复/屏蔽的单次条数上限（屏蔽平台限制 50） */
const SHIELD_BATCH = 50;
const REPLY_BATCH = 20;

export interface CommentQuery {
  advertiserIds: string[];
  /** 毫秒时间戳，必须成对出现 */
  startTime?: number;
  endTime?: number;
  keyword?: string;
  /** 1 未回复 / 2 已回复 */
  replyStatus?: number;
  /** 1 一级 / 2 二级 */
  commentLevel?: number;
  /** 1 未隐藏 / 2 已隐藏 */
  shieldStatus?: number;
  /** 视频 ID 或视频名称 */
  photoQueryValue?: string;
}

export interface CommentRow {
  /** 主账户（写操作用它发起）—— 优先取非只读账户 */
  advertiserId: string;
  accountName: string | null;
  /**
   * 这条评论出现在哪些账户下。
   * 实测同一快手号/同一条视频被多个账户投放时，comment_id 完全相同（5 户 → 同 12 条评论），
   * 所以必须按 comment_id 去重合并，否则列表会出现 5 份同样的评论。
   */
  advertiserIds: string[];
  accountNames: string[];
  commentId: string;
  rootCommentId: string;
  authorId: string;
  nickname: string;
  content: string;
  photoId: string;
  photoName: string | null;
  photoAuthorId: string;
  level: number;
  favNum: number;
  postTime: number;
  replyStatus: number;
  shieldStatus: number;
  shieldType: number;
  isTop: boolean;
  emotionUrl: string | null;
  /**
   * 这条评论是不是「我们自己（视频所属快手号）」发的 —— 即我们回复别人后，
   * 平台会把回复也当作一条二级评论返回（comment_author_id == photo_author_id）。
   * 列表里必须剔掉，否则「未回复」数被自己的回复撑高、还得回复自己。
   */
  isSelf: boolean;
}

export interface CommentListResult {
  rows: CommentRow[];
  /** 平台侧各账户 total_count 之和（可能大于 rows.length，说明被 PER_ACCOUNT_CAP 截断） */
  total: number;
  truncated: boolean;
  /** 被剔除的「本账号自己发的回复」条数（去重后），前端用来解释数字差异 */
  selfFiltered: number;
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  fetchedAt: string;
}

export interface ReplyItem {
  /** 被回复的评论 ID */
  commentId: string;
  photoId: string;
  photoAuthorId: string;
  /** 被回复的用户（一级评论作者 / 二级评论作者） */
  replyToUserId: string;
  content: string;
}

export interface ShieldItem {
  commentId: string;
  photoId: string;
}

/** 批量操作的行：每行自带账户（跨账户平铺的表格里一行可能来自不同账户） */
export interface BatchShieldItem extends ShieldItem {
  advertiserId: string;
}

export interface BatchReplyItem extends BatchShieldItem {
  photoAuthorId: string;
  replyToUserId: string;
  content: string;
}

@Injectable()
export class CommentService {
  private readonly logger = new Logger(CommentService.name);

  constructor(
    private readonly gateway: MapiGateway,
    private readonly prisma: PrismaService,
  ) {}

  /* ---------------- 查询 ---------------- */

  async list(query: CommentQuery): Promise<CommentListResult> {
    const advertiserIds = Array.from(new Set((query.advertiserIds ?? []).filter(Boolean)));
    if (advertiserIds.length === 0) throw new BadRequestException('请至少选择一个广告账户');

    const accounts = await this.prisma.oauthAccount.findMany({
      where: { advertiserId: { in: advertiserIds } },
      select: { advertiserId: true, accountName: true, readOnly: true },
    });
    const nameOf = new Map(accounts.map((a) => [a.advertiserId, a.accountName]));

    const readOnlySet = new Set(accounts.filter((a) => a.readOnly).map((a) => a.advertiserId));
    const failures: CommentListResult['failures'] = [];
    /** key = comment_id —— 同一快手号下同一评论只会有一条，跨账户重复出现要合并 */
    const merged = new Map<string, CommentRow>();
    /** 本账号自己发的回复（comment_author_id == photo_author_id）：列表里一律剔除 */
    const selfIds = new Set<string>();
    let truncated = false;

    const bodyBase: Record<string, unknown> = {};
    if (query.startTime && query.endTime) {
      bodyBase.post_time_start = query.startTime;
      bodyBase.post_time_end = query.endTime;
    }
    if (query.keyword?.trim()) bodyBase.comment_content = query.keyword.trim();
    if (query.replyStatus) bodyBase.reply_status = query.replyStatus;
    if (query.commentLevel) bodyBase.comment_level = query.commentLevel;
    if (query.shieldStatus) bodyBase.shield_status = query.shieldStatus;
    if (query.photoQueryValue?.trim()) bodyBase.photo_query_value = query.photoQueryValue.trim();

    // 并发扇出：每个账户一次请求，单账户失败不影响其他账户
    await Promise.all(
      advertiserIds.map(async (advertiserId) => {
        try {
          let fetched = 0;
          for (let page = 1; page <= MAX_PAGES; page += 1) {
            const data = await this.gateway.call<{
              total_count?: number;
              details?: Array<Record<string, unknown>>;
            }>({
              advertiserId,
              path: MAPI_PATHS.COMMENT_LIST,
              body: {
                advertiser_id: this.numericId(advertiserId),
                page,
                page_size: PAGE_SIZE,
                ...bodyBase,
              },
              action: 'comment/list',
              category: 'query',
            });
            const details = data?.details ?? [];
            const count = data?.total_count ?? details.length;
            for (const d of details) {
              const row = this.toRow(advertiserId, nameOf.get(advertiserId) ?? null, d);
              // 自己回自己的不算待维护评论：平台把我们发出的回复也当二级评论返回，
              // 不去掉会导致「未回复」虚高、并且让人以为要回复自己。
              if (row.isSelf) {
                selfIds.add(row.commentId);
                continue;
              }
              /**
               * 平台筛选不可靠，这里再兜一遍：
               * 实测 shield_status=1（未隐藏）时，被「平台侧隐藏」(shield_type=4) 的评论
               * 仍会照样返回（620/621 两户复现）。所以列表口径以本地字段为准，
               * 否则「未回复」里会冒出已屏蔽的评论。
               */
              if (query.shieldStatus === 1 && row.shieldStatus === 2) continue;
              if (query.shieldStatus === 2 && row.shieldStatus !== 2) continue;
              if (query.replyStatus && row.replyStatus !== query.replyStatus) continue;
              if (query.commentLevel && row.level !== query.commentLevel) continue;
              const hit = merged.get(row.commentId);
              if (hit) {
                if (!hit.advertiserIds.includes(advertiserId)) {
                  hit.advertiserIds.push(advertiserId);
                  hit.accountNames.push(row.accountName ?? advertiserId);
                }
              } else {
                merged.set(row.commentId, row);
              }
            }
            fetched += details.length;
            if (details.length === 0 || fetched >= count) break;
          }
          if (fetched === MAX_PAGES * PAGE_SIZE) truncated = true;
        } catch (err) {
          const message = (err as Error)?.message ?? '请求失败';
          failures.push({ advertiserId, accountName: nameOf.get(advertiserId) ?? null, message });
          this.logger.warn(`评论拉取失败 ${advertiserId}: ${message}`);
        }
      }),
    );

    const rows = Array.from(merged.values());
    // 写操作的主账户：优先非只读，避免「评论只在只读户下展示」导致回复按钮全灰
    for (const r of rows) {
      const writable = r.advertiserIds.find((id) => !readOnlySet.has(id));
      if (writable) {
        r.advertiserId = writable;
        r.accountName = nameOf.get(writable) ?? r.accountName;
      }
    }
    rows.sort((a, b) => b.postTime - a.postTime);
    return {
      rows,
      total: rows.length,
      truncated,
      selfFiltered: selfIds.size,
      failures,
      fetchedAt: new Date().toISOString(),
    };
  }

  /** 楼中楼：一级评论 + 其下二级回复 */
  async tree(advertiserId: string, commentId: string): Promise<{ root: CommentRow | null; children: CommentRow[] }> {
    this.assertId(advertiserId, 'advertiserId');
    this.assertId(commentId, 'commentId');
    const data = await this.gateway.call<{
      root_comment_detail?: Record<string, unknown>;
      child_comment_detail_list?: Array<Record<string, unknown>>;
    }>({
      advertiserId,
      path: MAPI_PATHS.COMMENT_TREE,
      body: { advertiser_id: this.numericId(advertiserId), comment_id: Number(commentId) },
      action: 'comment/tree',
      category: 'query',
    });
    const name = await this.accountName(advertiserId);
    return {
      root: data?.root_comment_detail ? this.toRow(advertiserId, name, data.root_comment_detail) : null,
      children: (data?.child_comment_detail_list ?? []).map((d) => this.toRow(advertiserId, name, d)),
    };
  }

  /* ---------------- 写操作 ---------------- */

  async reply(advertiserId: string, items: ReplyItem[]) {
    this.assertId(advertiserId, 'advertiserId');
    if (!items?.length) throw new BadRequestException('回复内容为空');
    await this.assertWritable(advertiserId);

    const results: Array<{ commentId: string; ok: boolean; code?: number; message?: string }> = [];
    for (const chunk of this.chunk(items, REPLY_BATCH)) {
      const data = await this.gateway.call<{ reply_result_list?: Array<Record<string, unknown>> }>({
        advertiserId,
        path: MAPI_PATHS.COMMENT_REPLY,
        body: {
          advertiser_id: this.numericId(advertiserId),
          reply_list: chunk.map((it) => ({
            reply_to_comment_id: Number(it.commentId),
            photo_id: it.photoId,
            photo_author_id: Number(it.photoAuthorId),
            reply_to_user_id: Number(it.replyToUserId),
            reply_content: it.content,
          })),
        },
        action: 'comment/reply',
        category: 'create',
      });
      const list = data?.reply_result_list ?? [];
      // 平台逐条返回结果，必须逐条核对，不能整批当成功
      for (const it of chunk) {
        const hit = list.find((r) => String(r.reply_to_comment_id) === String(it.commentId));
        const code = hit ? Number(hit.reply_result) : undefined;
        results.push({
          commentId: it.commentId,
          ok: code === 1,
          code,
          message: code === 1 ? undefined : code ? `平台返回 ${code}` : '平台未返回该条结果',
        });
      }
    }
    return { results };
  }

  async shield(advertiserId: string, items: ShieldItem[]) {
    this.assertId(advertiserId, 'advertiserId');
    if (!items?.length) throw new BadRequestException('未选择要屏蔽的评论');
    await this.assertWritable(advertiserId);

    let done = 0;
    for (const chunk of this.chunk(items, SHIELD_BATCH)) {
      await this.gateway.call({
        advertiserId,
        path: MAPI_PATHS.COMMENT_SHIELD,
        body: {
          advertiser_id: this.numericId(advertiserId),
          shield_list: chunk.map((it) => ({ comment_id: Number(it.commentId), photo_id: it.photoId })),
        },
        action: 'comment/shield',
        category: 'create',
      });
      done += chunk.length;
    }
    return { shielded: done };
  }

  /**
   * 批量屏蔽（跨账户）。
   * 平铺表格里勾选的评论可能来自不同账户，平台接口只能按单账户下发 →
   * 服务端按 advertiserId 分组、每组单独过只读校验、再按 50 条分片。
   * 单账户失败不影响其他账户，失败原因逐账户返回。
   */
  async shieldBatch(items: BatchShieldItem[]) {
    const clean = (items ?? []).filter((it) => it?.advertiserId && it?.commentId && it?.photoId);
    if (clean.length === 0) throw new BadRequestException('未选择要屏蔽的评论');

    const groups = new Map<string, BatchShieldItem[]>();
    for (const it of clean) {
      const arr = groups.get(it.advertiserId);
      if (arr) arr.push(it);
      else groups.set(it.advertiserId, [it]);
    }

    const failures: Array<{ advertiserId: string; count: number; message: string }> = [];
    let shielded = 0;
    for (const [advertiserId, list] of groups) {
      try {
        await this.assertWritable(advertiserId);
        for (const chunk of this.chunk(list, SHIELD_BATCH)) {
          await this.gateway.call({
            advertiserId,
            path: MAPI_PATHS.COMMENT_SHIELD,
            body: {
              advertiser_id: this.numericId(advertiserId),
              shield_list: chunk.map((it) => ({ comment_id: Number(it.commentId), photo_id: it.photoId })),
            },
            action: 'comment/shield',
            category: 'create',
          });
          shielded += chunk.length;
        }
      } catch (err) {
        const message = (err as Error)?.message ?? '请求失败';
        failures.push({ advertiserId, count: list.length, message });
        this.logger.warn(`批量屏蔽失败 ${advertiserId}: ${message}`);
      }
    }
    return { shielded, requested: clean.length, failures };
  }

  /** 批量回复（同一条文案回多条评论，跨账户分组；逐条核对平台 reply_result） */
  async replyBatch(items: BatchReplyItem[]) {
    const clean = (items ?? []).filter(
      (it) => it?.advertiserId && it?.commentId && it?.photoId && String(it?.content ?? '').trim(),
    );
    if (clean.length === 0) throw new BadRequestException('未选择要回复的评论或回复内容为空');

    const groups = new Map<string, BatchReplyItem[]>();
    for (const it of clean) {
      const arr = groups.get(it.advertiserId);
      if (arr) arr.push(it);
      else groups.set(it.advertiserId, [it]);
    }

    const results: Array<{ advertiserId: string; commentId: string; ok: boolean; code?: number; message?: string }> = [];
    for (const [advertiserId, list] of groups) {
      try {
        await this.assertWritable(advertiserId);
      } catch (err) {
        const message = (err as Error)?.message ?? '请求失败';
        for (const it of list) results.push({ advertiserId, commentId: it.commentId, ok: false, message });
        continue;
      }
      for (const chunk of this.chunk(list, REPLY_BATCH)) {
        try {
          const data = await this.gateway.call<{ reply_result_list?: Array<Record<string, unknown>> }>({
            advertiserId,
            path: MAPI_PATHS.COMMENT_REPLY,
            body: {
              advertiser_id: this.numericId(advertiserId),
              reply_list: chunk.map((it) => ({
                reply_to_comment_id: Number(it.commentId),
                photo_id: it.photoId,
                photo_author_id: Number(it.photoAuthorId),
                reply_to_user_id: Number(it.replyToUserId),
                reply_content: it.content.trim(),
              })),
            },
            action: 'comment/reply',
            category: 'create',
          });
          const list2 = data?.reply_result_list ?? [];
          for (const it of chunk) {
            const hit = list2.find((r) => String(r.reply_to_comment_id) === String(it.commentId));
            const code = hit ? Number(hit.reply_result) : undefined;
            results.push({
              advertiserId,
              commentId: it.commentId,
              ok: code === 1,
              code,
              message: code === 1 ? undefined : code ? `平台返回 ${code}` : '平台未返回该条结果',
            });
          }
        } catch (err) {
          const message = (err as Error)?.message ?? '请求失败';
          for (const it of chunk) results.push({ advertiserId, commentId: it.commentId, ok: false, message });
        }
      }
    }
    return { results, ok: results.filter((r) => r.ok).length, total: results.length };
  }

  /** 置顶 / 取消置顶 */
  async toggleTop(advertiserId: string, commentId: string, photoId: string, top: boolean) {
    this.assertId(advertiserId, 'advertiserId');
    this.assertId(commentId, 'commentId');
    await this.assertWritable(advertiserId);
    await this.gateway.call({
      advertiserId,
      path: top ? MAPI_PATHS.COMMENT_SET_TOP : MAPI_PATHS.COMMENT_CANCEL_TOP,
      body: { advertiser_id: this.numericId(advertiserId), comment_id: Number(commentId), photo_id: photoId },
      action: top ? 'comment/setTop' : 'comment/cancelTop',
      category: 'create',
    });
    return { ok: true };
  }

  /* ---------------- 内部 ---------------- */

  /**
   * 平台原始行 → 前端行。
   * photo_id 是 19 位、comment_id 是 13 位 —— 一律转字符串，避免 JS 数字精度丢失；
   * photo_id 平台有时返回数字有时字符串，统一 String()。
   */
  private toRow(advertiserId: string, accountName: string | null, d: Record<string, unknown>): CommentRow {
    const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
    const authorId = s(d.comment_author_id);
    const photoAuthorId = s(d.photo_author_id);
    return {
      advertiserId,
      accountName,
      advertiserIds: [advertiserId],
      accountNames: [accountName ?? advertiserId],
      commentId: s(d.comment_id),
      rootCommentId: s(d.root_comment_id),
      authorId,
      nickname: s(d.nickname ?? d.nick_name),
      content: s(d.comment_content),
      photoId: s(d.photo_id),
      photoName: d.photo_name ? String(d.photo_name) : null,
      photoAuthorId,
      // 评论作者 == 视频作者 → 我们自己发的（官方号回复）
      isSelf: Boolean(authorId) && authorId === photoAuthorId,
      level: Number(d.comment_level ?? 1),
      favNum: Number(d.fav_num ?? 0),
      postTime: Number(d.post_time ?? 0),
      replyStatus: Number(d.reply_status ?? 1),
      shieldStatus: Number(d.shield_status ?? 1),
      shieldType: Number(d.shield_type ?? 0),
      isTop: Boolean(d.is_top_comment),
      emotionUrl: d.emotion_url ? String(d.emotion_url) : null,
    };
  }

  /** 🚫 代投白名单（只读）账户禁止回复/屏蔽 —— 与上计划、盯盘调整同一道闸 */
  private async assertWritable(advertiserId: string): Promise<void> {
    const locked = await this.prisma.oauthAccount.findFirst({
      where: { advertiserId, readOnly: true },
      select: { accountName: true },
    });
    if (locked) {
      throw new BadRequestException(
        `账户 ${locked.accountName ?? '未命名账户'}(${advertiserId})在「代投白名单」内，仅可查看，禁止回复/屏蔽评论`,
      );
    }
  }

  private async accountName(advertiserId: string): Promise<string | null> {
    const a = await this.prisma.oauthAccount.findUnique({
      where: { advertiserId },
      select: { accountName: true },
    });
    return a?.accountName ?? null;
  }

  private numericId(advertiserId: string): number {
    const n = Number(advertiserId);
    if (!Number.isFinite(n)) throw new BadRequestException(`广告账户 ID 不合法：${advertiserId}`);
    return n;
  }

  private assertId(v: string, field: string): void {
    if (!v || !/^\d+$/.test(v)) throw new BadRequestException(`${field} 不合法`);
  }

  private chunk<T>(arr: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }
}
