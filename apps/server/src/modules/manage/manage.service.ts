import { BadRequestException, Injectable } from '@nestjs/common';
import { MAPI_PATHS, PLAN_PATHS, PUT_STATUS_CODE, yuanToLi } from '@wkbd/shared';
import { MapiGateway } from '../../mapi/mapi.gateway';
import { PrismaService } from '../../prisma/prisma.service';
import { CreativeAttrsService } from '../report/creative-attrs.service';
import { PlanApi, StatusUpdateResult } from '../plan/plan.api';

/** 盯盘看板「进入账户」后的层级 */
export type ManageLevel = 'campaign' | 'unit' | 'creative';

/** 批量操作的单条结果（逐条回报，绝不把部分失败当成功） */
export interface BatchItemResult {
  id: string;
  ok: boolean;
  message?: string;
}

export interface StructureItem {
  id: string;
  name: string | null;
  putStatus: number;
  /** 归属：组/创意带 campaignId，创意还带 unitId */
  campaignId: string | null;
  unitId: string | null;
  /** 单日预算（元）—— 计划/组；0 = 不限 */
  dayBudgetYuan: number;
  /** 出价（元）—— 仅组 */
  bidYuan: number;
  /** 出价类型（1 CPM / 2 CPC / 6 OCPC / 10 OCPM / 12 MCB）—— 仅组 */
  bidType: number | null;
  /** 投放时段（24*7 的 0/1 串）—— 仅组；null = 全时段 */
  scheduleTime: string | null;
  /** 投放版位 scene_ids —— 仅组；用于核验平台是否把优选(1)静默扩成 [1,10] 联盟 */
  sceneIds: number[] | null;
  /** 创意用到的视频素材 photoId —— 仅创意；用于判断「这条素材是否已经上过计划」 */
  photoIds?: string[] | null;
  /** 创意文案描述 —— 仅创意；补创意时复用已验证文案 */
  description?: string | null;
  /** 创意行动按钮文案 —— 仅创意 */
  actionBarText?: string | null;
  /** 平台原始行（仅创意层返回，用于核对标签/原生标识等未建模字段） */
  raw?: Record<string, unknown> | null;
  /** 原生广告标识 outer_loop_native（0 非原生 / 1 原生）—— 组与创意必须一致，否则平台报「原生标识不统一」 */
  outerLoopNative?: number | null;
  /** 创意点击监测链接 —— 仅创意；补创意时必须带上（平台校验「点击监测链接必填」） */
  clickTrackUrl?: string | null;
  putStatusText: string;
}

const PUT_STATUS_TEXT: Record<number, string> = {
  1: '投放中',
  2: '暂停',
  3: '已删除',
};

/**
 * 盯盘看板「进入账户」的结构查询与层级调整。
 *
 * 路径备忘（2026-09-29 按官方文档核对）：
 *   结构：gw/dsp/{campaign,unit,creative}/list
 *   状态：v1/…/update/status（复用 PlanApi —— 它已处理「只传复数主键 + 检查 errors」）
 *   计划预算：gw/dsp/campaign/update（day_budget，厘，0=不限）
 *   组预算：  v1/ad_unit/update/day_budget（单组）
 *   组出价：  v1/ad_unit/update/bid（支持 unit_ids 批量）
 *   组时段：  gw/dsp/unit/update —— ⚠️ unit_name / bid_type 必填，
 *             所以改时段前必须先回读该组拿到这两个字段。
 */
@Injectable()
export class ManageService {
  constructor(
    private readonly gateway: MapiGateway,
    private readonly planApi: PlanApi,
    private readonly prisma: PrismaService,
    private readonly creativeAttrs: CreativeAttrsService,
  ) {}

  /**
   * 🚫 代投白名单（只读账户）拦截 —— 与上计划任务同一道闸：
   * 白名单内账户只能看数据，开关/删除/预算/出价/时段等一切调整都在入口拒绝。
   */
  private async assertWritable(advertiserId: string): Promise<void> {
    const locked = await this.prisma.oauthAccount.findFirst({
      where: { advertiserId, readOnly: true },
      select: { advertiserId: true, accountName: true },
    });
    if (locked) {
      throw new BadRequestException(
        `账户 ${locked.accountName ?? '未命名账户'}(${locked.advertiserId})在「代投白名单」内，仅可查看数据，禁止调整`,
      );
    }
  }

  /* ---------------- 结构查询 ---------------- */

  async listStructure(
    advertiserId: string,
    level: ManageLevel,
    parent?: { campaignId?: string; unitId?: string },
  ): Promise<StructureItem[]> {
    const items: Array<Record<string, unknown>> = [];
    if (level === 'campaign') {
      // 全量分页拉取（每页 200，上限 25 页 = 5000 个，足够）
      for (let page = 1; page <= 25; page += 1) {
        const body: Record<string, unknown> = {
          advertiser_id: this.numericId(advertiserId),
          page,
          page_size: 200,
        };
        const data = await this.gateway.call<Record<string, unknown>>({
          advertiserId,
          path: PLAN_PATHS.CAMPAIGN_LIST,
          body,
          category: 'query',
          action: 'manage.campaign.list',
          retry: true,
        });
        const list = this.pickList(data);
        items.push(...list);
        if (list.length < 200) break;
      }
      return items.map((r) => this.normalizeItem('campaign', r));
    }

    if (level === 'unit') {
      for (let page = 1; page <= 25; page += 1) {
        const body: Record<string, unknown> = {
          advertiser_id: this.numericId(advertiserId),
          page,
          page_size: 200,
        };
        if (parent?.campaignId) body.campaign_id = this.numericId(parent.campaignId);
        const data = await this.gateway.call<Record<string, unknown>>({
          advertiserId,
          path: PLAN_PATHS.UNIT_LIST,
          body,
          category: 'query',
          action: 'manage.unit.list',
          retry: true,
        });
        const list = this.pickList(data);
        items.push(...list);
        if (list.length < 200) break;
      }
      return items.map((r) => this.normalizeItem('unit', r));
    }

    // creative
    for (let page = 1; page <= 25; page += 1) {
      const body: Record<string, unknown> = {
        advertiser_id: this.numericId(advertiserId),
        page,
        page_size: 200,
      };
      if (parent?.unitId) body.unit_id = this.numericId(parent.unitId);
      else if (parent?.campaignId) body.campaign_id = this.numericId(parent.campaignId);
      const data = await this.gateway.call<Record<string, unknown>>({
        advertiserId,
        path: PLAN_PATHS.CREATIVE_LIST,
        body,
        category: 'query',
        action: 'manage.creative.list',
        retry: true,
      });
      const list = this.pickList(data);
      items.push(...list);
      if (list.length < 200) break;
    }
    return items.map((r) => this.normalizeItem('creative', r));
  }

  /** 按 ID 批量回读层级状态：全量 structure 列表在 UAX 账户下会漏掉常规计划（平台列表接口行为），
   *  一律用带 ids 的精确查询拿投放状态（put_status 1=投放 2=暂停 3=删除） */
  async listByIds(advertiserId: string, level: ManageLevel, ids: string[]): Promise<StructureItem[]> {
    if (!ids.length) return [];
    const take = ids.slice(0, 200);
    const found =
      level === 'campaign'
        ? await this.planApi.listCampaigns(advertiserId, take)
        : level === 'unit'
          ? await this.planApi.listUnits(advertiserId, take)
          : await this.planApi.listCreatives(advertiserId, take);
    return (found || []).map((r) => this.normalizeItem(level, r));
  }

  private normalizeItem(level: ManageLevel, r: Record<string, unknown>): StructureItem {
    const putStatus = Number(r.put_status ?? 0);
    const base = {
      id: String(
        level === 'campaign'
          ? r.campaign_id
          : level === 'unit'
            ? r.unit_id
            : r.creative_id,
      ),
      name: (level === 'campaign' ? r.campaign_name : level === 'unit' ? r.unit_name : r.creative_name) as string | null,
      putStatus,
      putStatusText: PUT_STATUS_TEXT[putStatus] ?? `未知(${putStatus})`,
      campaignId: r.campaign_id != null ? String(r.campaign_id) : null,
      unitId: r.unit_id != null ? String(r.unit_id) : null,
      dayBudgetYuan: this.liToYuan(this.num(r.day_budget)),
      // 出价：OCPM 存 bid，OCPC 存 cpa_bid；0 视为「未设出价」（UAX 自动出价的组就是 0）
      bidYuan: this.liToYuan(this.num(r.bid) > 0 ? this.num(r.bid) : this.num(r.cpa_bid)),
      bidType: r.bid_type != null ? Number(r.bid_type) : null,
      scheduleTime: (r.schedule_time as string | undefined) ?? null,
      // 注意：组创建入参是 scene_id（单数），列表返回也是 scene_id —— 两者都兼容
      sceneIds: (() => {
        if (level !== 'unit') return null;
        const raw = r.scene_id ?? r.scene_ids;
        return Array.isArray(raw) ? raw.map((x) => Number(x)) : raw != null ? [Number(raw)] : null;
      })(),
      // 创意：把用到的素材 photoId 也带出来（补素材前要先知道哪些已经上过）
      photoIds: (() => {
        if (level !== 'creative') return null;
        const out = new Set<string>();
        if (r.photo_id != null && String(r.photo_id) !== '') out.add(String(r.photo_id));
        const vids = (r.creative_videos ?? r.videos ?? []) as Array<Record<string, unknown>>;
        if (Array.isArray(vids)) {
          for (const v of vids) {
            const pid = v?.photo_id ?? v?.photoId;
            if (pid != null && String(pid) !== '') out.add(String(pid));
          }
        }
        return [...out];
      })(),
      description: level === 'creative' ? ((r.description as string | undefined) ?? null) : null,
      actionBarText: level === 'creative' ? ((r.action_bar_text as string | undefined) ?? null) : null,
      raw: level === 'campaign' || level === 'unit' || level === 'creative' ? r : null,
      outerLoopNative: r.outer_loop_native != null ? Number(r.outer_loop_native) : null,
      clickTrackUrl:
        level === 'creative'
          ? ((r.click_track_url as string | undefined) ?? (r.click_url as string | undefined) ?? null)
          : null,
    };
    return base;
  }

  /**
   * 往**已存在的组**里追加自定义创意（每条创意一个视频素材）。
   *
   * 场景：手工在平台建好一个计划/组后，用未上过计划的素材批量补创意。
   * 逐条提交、逐条回报——平台可能部分成功，不能假定全成功。
   */
  async createCreatives(
    advertiserId: string,
    unitId: string,
    items: Array<{
      photoId: string;
      name?: string;
      description?: string;
      actionBarText?: string;
      clickTrackUrl?: string;
      imageToken?: string;
      /** 额外原样下发的字段（如原生标识/创意标签/kol），用于复刻已有点位的创意参数 */
      fields?: Record<string, unknown>;
    }>,
  ): Promise<Array<{ photoId: string; ok: boolean; creativeId?: string; error?: string }>> {
    await this.assertWritable(advertiserId);
    const out: Array<{ photoId: string; ok: boolean; creativeId?: string; error?: string }> = [];
    for (const it of items) {
      // 先铺「复刻字段」（原生标识、创意标签、kol 等），再用本次明确的字段覆盖关键项
      const body: Record<string, unknown> = { ...(it.fields || {}) };
      Object.assign(body, {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(unitId),
        creative_name: String(it.name || `创意-${it.photoId}`).slice(0, 120),
        creative_material_type: 1,
        action_bar_text: (it.actionBarText || '立即下载').trim(),
        photo_id: it.photoId,
      });
      if (it.imageToken) body.image_token = String(it.imageToken);
      if (it.description) body.description = String(it.description).slice(0, 60);
      // 平台校验「点击监测链接必填」：自定义创意用 click_track_url
      if (it.clickTrackUrl) body.click_track_url = String(it.clickTrackUrl);
      try {
        const data = await this.gateway.call<Record<string, unknown>>({
          advertiserId,
          path: PLAN_PATHS.CREATIVE_CREATE,
          body,
          category: 'creative',
          action: 'manage.creative.create',
        });
        out.push({ photoId: it.photoId, ok: true, creativeId: String(data?.creative_id ?? '') });
        // 创意属性即建即存（平台 list 接口不回广告语/分类，赛马聚合靠本地这份）
        if (data?.creative_id) {
          await this.creativeAttrs
            .upsertFromCreate(advertiserId, String(data.creative_id), {
              creativeName: it.name,
              unitId,
              description: it.description,
              tags: Array.isArray(it.fields?.creative_tag) ? (it.fields.creative_tag as string[]) : undefined,
              categoryId: typeof it.fields?.creative_category === 'number' ? (it.fields.creative_category as number) : undefined,
              actionBarText: it.actionBarText,
            })
            .catch(() => undefined); // 属性落库失败不影响创建结果
        }
      } catch (e) {
        out.push({ photoId: it.photoId, ok: false, error: (e as Error).message.slice(0, 200) });
      }
    }
    return out;
  }

  /**
   * 搜索广告组批量灌关键词（v2/word_info/create）。
   *
   * 平台约束：单次 ≤1000 个词、单词 ≤20 字；match_type 1 精确 / 2 短语 / 3 广泛。
   * 返回平台 success_list / error_list 原样透传 —— 部分失败不会被瞒成成功。
   */
  async createWords(
    advertiserId: string,
    unitId: string,
    words: Array<{ word: string; matchType?: number }>,
    campaignId?: string,
  ): Promise<{ total: number; successCount: number; failed: Array<{ word: string; error?: string }> }> {
    await this.assertWritable(advertiserId);
    const clean = words
      .map((w) => ({
        word: String(w.word || '').trim().slice(0, 20),
        match_type: Number(w.matchType) === 1 || Number(w.matchType) === 2 ? Number(w.matchType) : 3,
      }))
      .filter((w) => w.word);
    if (!clean.length) throw new BadRequestException('关键词列表为空');
    if (clean.length > 1000) throw new BadRequestException(`单次最多 1000 个关键词，当前 ${clean.length}`);
    const body: Record<string, unknown> = {
      advertiser_id: this.numericId(advertiserId),
      unit_id: this.numericId(unitId),
      word_infos: clean,
    };
    if (campaignId) body.campaign_id = this.numericId(campaignId); // 平台要求：组挂在计划下时必须带计划 ID，缺了报 600064
    const data = await this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: MAPI_PATHS.WORD_INFO_CREATE,
      body,
      action: 'manage.word.create',
    });
    const successList = Array.isArray(data?.success_list) ? data.success_list : [];
    const errorList = Array.isArray(data?.error_list) ? data.error_list : [];
    return {
      total: clean.length,
      successCount: successList.length,
      failed: errorList.map((w: Record<string, unknown>) => ({
        word: String(w.word || ''),
        error: String(w.error_reason || ''),
      })),
    };
  }

  /**
   * 搜索广告组关键词列表（v2/word_info/list）。
   *
   * 返回 details 原样透传（word_info_id/word/match_type/put_status）。
   */
  async listWords(
    advertiserId: string,
    unitId: string,
  ): Promise<Array<Record<string, unknown>>> {
    const data = await this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: MAPI_PATHS.WORD_INFO_LIST,
      body: {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(unitId),
      },
      action: 'manage.word.list',
    });
    return Array.isArray(data?.details) ? (data.details as Array<Record<string, unknown>>) : [];
  }

  /**
   * 搜索广告组批量改关键词投放状态（v2/word_info/update/status）。
   *
   * 平台硬约束：word_info_ids 单次 ≤20；put_status 1=投放 2=暂停。
   * 平台没有删除关键词接口——「删词」等效于暂停（不参竞价，可随时恢复）。
   * 自动按 20 个一批切分，返回累计成功/失败。
   */
  async updateWordStatus(
    advertiserId: string,
    wordInfoIds: string[],
    putStatus: 1 | 2,
  ): Promise<{ total: number; successCount: number; failed: string[] }> {
    await this.assertWritable(advertiserId);
    const ids = [...new Set(wordInfoIds.map((v) => this.numericId(String(v))).filter(Boolean))].slice(0, 1000);
    if (!ids.length) throw new BadRequestException('关键词 ID 列表为空');
    let successCount = 0;
    const failed: string[] = [];
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      try {
        const data = await this.gateway.call<Record<string, unknown>>({
          advertiserId,
          path: MAPI_PATHS.WORD_INFO_UPDATE_STATUS,
          body: {
            advertiser_id: this.numericId(advertiserId),
            word_info_ids: batch,
            put_status: putStatus,
          },
          action: 'manage.word.updateStatus',
        });
        const ok = Array.isArray(data?.word_info_ids) ? (data.word_info_ids as unknown[]).length : 0;
        successCount += ok;
        if (ok < batch.length) for (const id of batch.slice(ok)) failed.push(String(id));
      } catch (e) {
        failed.push(...batch.map(String));
        if (failed.length && (e as Error).message.includes('401000')) break; // 参数类错误直接终止，避免整批白打
      }
    }
    return { total: ids.length, successCount, failed };
  }

  /**
   * 在已有计划下新建广告组（参数从现有组克隆）。
   *
   * 场景：单组创意上限 15 条，素材多的时候要拆第二个组。
   * 克隆时剔除平台只读字段，避免「字段不可修改」类报错。
   */
  async createUnit(
    advertiserId: string,
    campaignId: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    const body: Record<string, unknown> = { ...payload };
    for (const k of [
      'unit_id',
      'create_time',
      'update_time',
      'review_detail',
      'status',
      'study_status',
      'support_unit_ids',
      'page_audit_status',
      'audit_status',
      'reject_reason',
    ]) {
      delete body[k];
    }
    body.advertiser_id = this.numericId(advertiserId);
    body.campaign_id = this.numericId(campaignId);
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_CREATE,
      body,
      category: 'create',
      action: 'manage.unit.create',
    });
  }

  /** 改计划/组/创意名称。组更新要求带 unit_name + bid_type（平台校验），改名时先回读组再提交 */
  async rename(
    advertiserId: string,
    level: 'campaign' | 'unit' | 'creative',
    id: string,
    name: string,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    return this.sendRename(advertiserId, level, id, name);
  }

  /** 内部：真正下发改名（不含只读校验） */
  private async sendRename(
    advertiserId: string,
    level: 'campaign' | 'unit' | 'creative',
    id: string,
    name: string,
  ): Promise<Record<string, unknown>> {
    const newName = String(name || '').trim();
    if (!newName) throw new Error('新名称不能为空');
    if (newName.length > 100) throw new Error('名称超过 100 字，平台会拒收');

    if (level === 'creative') {
      const list = await this.planApi.listCreatives(advertiserId, [id]);
      const cur = list.find((c) => String(c.creative_id ?? c.id) === String(id));
      if (!cur) throw new Error(`未找到创意 ${id}（可能已被删除）`);
      return this.gateway.call<Record<string, unknown>>({
        advertiserId,
        path: PLAN_PATHS.CREATIVE_UPDATE,
        body: {
          advertiser_id: this.numericId(advertiserId),
          creative_id: this.numericId(id),
          creative_name: newName,
        },
        category: 'create',
        action: 'manage.creative.rename',
      });
    }

    if (level === 'campaign') {
      return this.gateway.call<Record<string, unknown>>({
        advertiserId,
        path: PLAN_PATHS.CAMPAIGN_UPDATE,
        body: {
          advertiser_id: this.numericId(advertiserId),
          campaign_id: this.numericId(id),
          campaign_name: newName,
        },
        category: 'create',
        action: 'manage.campaign.rename',
      });
    }
    const units = await this.planApi.listUnits(advertiserId, [id]);
    const unit = units[0];
    if (!unit) throw new Error(`未找到广告组 ${id}（可能已被删除）`);
    if (unit.bid_type == null) throw new Error('平台未返回组出价类型，无法安全改名');
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(id),
        unit_name: newName,
        bid_type: Number(unit.bid_type),
      },
      category: 'create',
      action: 'manage.unit.rename',
    });
  }

  /* ---------------- 层级操作 ---------------- */

  /** 批量改投放状态（1 投放 / 2 暂停 / 3 删除），复用 PlanApi 的部分失败处理 */
  async setStatus(
    advertiserId: string,
    level: ManageLevel,
    ids: string[],
    action: 'RUN' | 'PAUSE' | 'DELETE',
  ): Promise<StatusUpdateResult> {
    await this.assertWritable(advertiserId);
    const putStatus =
      action === 'RUN'
        ? PUT_STATUS_CODE.RUNNING
        : action === 'PAUSE'
          ? PUT_STATUS_CODE.PAUSED
          : PUT_STATUS_CODE.DELETED;
    if (level === 'campaign') return this.planApi.updateCampaignStatus(advertiserId, ids, putStatus);
    if (level === 'unit') return this.planApi.updateUnitStatus(advertiserId, ids, putStatus);
    return this.planApi.updateCreativeStatus(advertiserId, ids, putStatus);
  }

  /** 改计划日预算（元 → 厘；0 = 不限） */
  async updateCampaignBudget(
    advertiserId: string,
    campaignId: string,
    budgetYuan: number,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    return this.sendCampaignBudget(advertiserId, campaignId, budgetYuan);
  }

  /** 改组日预算（元 → 厘；0 = 不限） */
  async updateUnitBudget(
    advertiserId: string,
    unitId: string,
    budgetYuan: number,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    return this.sendUnitBudget(advertiserId, unitId, budgetYuan);
  }

  /* ---------------- 批量操作（多选后一次改多条） ---------------- */

  /**
   * 批量改预算。
   *
   * 平台没有批量预算接口（计划/组都是一次一个 id），只能逐条下发；
   * 这里做并发 3 的池子，逐条收集成功/失败，**不会把部分失败当成功**。
   * 平台下限：计划 ≥500 元、组 ≥100 元（0 = 不限），低于下限的直接本地拦掉省配额。
   */
  async batchBudget(
    advertiserId: string,
    level: 'campaign' | 'unit',
    items: Array<{ id: string; budgetYuan: number }>,
  ): Promise<{ total: number; ok: number; results: BatchItemResult[] }> {
    await this.assertWritable(advertiserId);
    const min = level === 'campaign' ? 500 : 100;
    const results = await this.runPool(items, 3, async (it) => {
      const yuan = Number(it.budgetYuan);
      if (!Number.isFinite(yuan) || yuan < 0) return { id: it.id, ok: false, message: '预算不合法' };
      if (yuan !== 0 && yuan < min) {
        return { id: it.id, ok: false, message: `${level === 'campaign' ? '计划' : '组'}预算不能低于 ${min} 元（0 = 不限）` };
      }
      try {
        if (level === 'campaign') await this.sendCampaignBudget(advertiserId, it.id, yuan);
        else await this.sendUnitBudget(advertiserId, it.id, yuan);
        return { id: it.id, ok: true };
      } catch (e) {
        return { id: it.id, ok: false, message: (e as Error).message.slice(0, 200) };
      }
    });
    return { total: items.length, ok: results.filter((r) => r.ok).length, results };
  }

  /**
   * 批量改出价（仅广告组，元 → 厘）。
   *
   * 单条走 `ad_unit/update/bid`（unit_id）；多条且同一个价可以走 unit_ids 批量，
   * 但「按各自现价 ±N%」时每条价不同 → 必须逐条。这里统一逐条，行为可预期。
   */
  async batchBid(
    advertiserId: string,
    items: Array<{ unitId: string; bidYuan: number }>,
  ): Promise<{ total: number; ok: number; results: BatchItemResult[] }> {
    await this.assertWritable(advertiserId);
    const results = await this.runPool(items, 3, async (it) => {
      const yuan = Number(it.bidYuan);
      if (!Number.isFinite(yuan) || yuan <= 0) return { id: it.unitId, ok: false, message: '出价必须大于 0' };
      if (yuan > 3000) return { id: it.unitId, ok: false, message: '出价超过平台上限 3000 元' };
      try {
        await this.gateway.call({
          advertiserId,
          path: PLAN_PATHS.UNIT_BID_UPDATE,
          body: {
            advertiser_id: this.numericId(advertiserId),
            unit_id: this.numericId(it.unitId),
            bid: yuanToLi(yuan),
          },
          category: 'create',
          action: 'manage.unit.update_bid',
        });
        return { id: it.unitId, ok: true };
      } catch (e) {
        return { id: it.unitId, ok: false, message: (e as Error).message.slice(0, 200) };
      }
    });
    return { total: items.length, ok: results.filter((r) => r.ok).length, results };
  }

  /** 批量改名（前缀/后缀/整体替换由前端算好最终名字传进来，服务端只负责逐条下发） */
  async batchRename(
    advertiserId: string,
    level: 'campaign' | 'unit' | 'creative',
    items: Array<{ id: string; name: string }>,
  ): Promise<{ total: number; ok: number; results: BatchItemResult[] }> {
    await this.assertWritable(advertiserId);
    const results = await this.runPool(items, 2, async (it) => {
      const name = String(it.name ?? '').trim();
      if (!name) return { id: it.id, ok: false, message: '新名称不能为空' };
      if (name.length > 100) return { id: it.id, ok: false, message: '名称超过 100 字' };
      try {
        await this.sendRename(advertiserId, level, it.id, name);
        return { id: it.id, ok: true };
      } catch (e) {
        return { id: it.id, ok: false, message: (e as Error).message.slice(0, 200) };
      }
    });
    return { total: items.length, ok: results.filter((r) => r.ok).length, results };
  }

  /** 并发池：固定并发跑完一批，返回与输入同序的结果 */
  private async runPool<T, R>(items: T[], limit: number, fn: (it: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length);
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const i = cursor;
        cursor += 1;
        if (i >= items.length) return;
        out[i] = await fn(items[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }

  /** 内部：改计划预算（不含只读校验，批量接口已统一校验过一次） */
  private sendCampaignBudget(advertiserId: string, campaignId: string, budgetYuan: number) {
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.CAMPAIGN_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        campaign_id: this.numericId(campaignId),
        // 文档（2260）：单位厘；0 表示预算不限；不能低于当日花费 120% 与原预算较小者
        day_budget: yuanToLi(budgetYuan),
      },
      category: 'create',
      action: 'manage.campaign.update_budget',
    });
  }

  /** 内部：改组预算 */
  private sendUnitBudget(advertiserId: string, unitId: string, budgetYuan: number) {
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_BUDGET_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(unitId),
        day_budget: yuanToLi(budgetYuan),
      },
      category: 'create',
      action: 'manage.unit.update_budget',
    });
  }

  /** 改账户日预算（元 → 厘；0 = 不限）。文档 2072：500 元 ≤ 值 ≤ 1 亿 */
  async updateAdvertiserBudget(
    advertiserId: string,
    budgetYuan: number,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: MAPI_PATHS.ADVERTISER_BUDGET_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        day_budget: yuanToLi(budgetYuan),
      },
      category: 'create',
      action: 'manage.advertiser.update_budget',
    });
  }

  /** 查账户日预算（doc 1961） */
  async getAdvertiserBudget(advertiserId: string): Promise<Record<string, unknown>> {
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: MAPI_PATHS.ADVERTISER_BUDGET_QUERY,
      body: { advertiser_id: this.numericId(advertiserId) },
      category: 'query',
      action: 'manage.advertiser.get_budget',
    });
  }

  /** 批量改组出价（元 → 厘） */
  async updateUnitBid(
    advertiserId: string,
    unitIds: string[],
    bidYuan: number,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    const ids = [...new Set(unitIds.filter(Boolean))];
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_BID_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        // 文档（1975）：unit_id 与 unit_ids 二选一；批量统一改成一个出价走 unit_ids
        ...(ids.length === 1
          ? { unit_id: this.numericId(ids[0]) }
          : { unit_ids: ids.map((id) => this.numericId(id)) }),
        bid: yuanToLi(bidYuan),
      },
      category: 'create',
      action: 'manage.unit.update_bid',
    });
  }

  /**
   * 改组投放时段（24*7 的 0/1 串）。
   * ⚠️ unit/update 的 unit_name 与 bid_type 是必填 —— 先回读该组再带上这两个字段，
   * 否则会被平台以「参数缺失」打回。
   */
  async updateUnitSchedule(
    advertiserId: string,
    unitId: string,
    scheduleTime: string,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    if (!/^[01]{168}$/.test(scheduleTime)) {
      throw new Error('投放时段格式不合法：应为 168 位（24小时×7天）的 0/1 字符串');
    }
    const units = await this.planApi.listUnits(advertiserId, [unitId]);
    const unit = units[0];
    if (!unit) throw new Error(`未找到广告组 ${unitId}（可能已被删除）`);
    const unitName = unit.unit_name;
    const bidType = unit.bid_type;
    if (unitName == null || bidType == null) {
      throw new Error('平台未返回组名称/出价类型，无法安全修改时段，请稍后重试');
    }
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(unitId),
        unit_name: String(unitName),
        bid_type: Number(bidType),
        schedule_time: scheduleTime,
      },
      category: 'create',
      action: 'manage.unit.update_schedule',
    });
  }

  /**
   * 组通用字段更新（gw/dsp/unit/update）。
   *
   * 平台校验要求更新必带 unit_name + bid_type，这里自动回读补齐；
   * fields 里放要改的字段（如 target 整体对象——target 是全量替换语义，必须传完整结构）。
   */
  async updateUnitFields(
    advertiserId: string,
    unitId: string,
    fields: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    await this.assertWritable(advertiserId);
    const units = await this.planApi.listUnits(advertiserId, [unitId]);
    const unit = units[0];
    if (!unit) throw new Error(`未找到广告组 ${unitId}（可能已被删除）`);
    if (unit.unit_name == null || unit.bid_type == null) {
      throw new Error('平台未返回组名称/出价类型，无法安全更新，请稍后重试');
    }
    return this.gateway.call<Record<string, unknown>>({
      advertiserId,
      path: PLAN_PATHS.UNIT_UPDATE,
      body: {
        advertiser_id: this.numericId(advertiserId),
        unit_id: this.numericId(unitId),
        unit_name: String(unit.unit_name),
        bid_type: Number(unit.bid_type),
        ...fields,
      },
      category: 'create',
      action: 'manage.unit.update_fields',
    });
  }

  /* ---------------- 内部工具 ---------------- */

  /** 响应列表字段名不统一，防御式取值 */
  private pickList(data: Record<string, unknown> | undefined): Array<Record<string, unknown>> {
    if (!data) return [];
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
    for (const key of ['campaign_list', 'unit_list', 'creative_list', 'list', 'records', 'details']) {
      const value = (data as Record<string, unknown>)[key];
      if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
    }
    return [];
  }

  private num(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  private liToYuan(li: number): number {
    return Math.round(li) / 1000;
  }

  /** 平台 ID 是 long，本地按 string 存，发请求时还原为数字 */
  private numericId(value: string): number | string {
    const trimmed = String(value).trim();
    return /^\d+$/.test(trimmed) && trimmed.length <= 15 ? Number(trimmed) : trimmed;
  }
}
