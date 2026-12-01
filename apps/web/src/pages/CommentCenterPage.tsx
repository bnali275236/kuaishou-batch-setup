import {
  CommentOutlined,
  DeleteOutlined,
  MessageOutlined,
  PushpinOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  DatePicker,
  Drawer,
  Empty,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import type { Key } from 'react';
import type { AccountSummary } from '@wkbd/shared';
import { api, explainError } from '../api/client';
import { quickPresets } from '../components/QuickRanges';
import {
  CATEGORIES,
  SHIELD_KINDS,
  categoryMeta,
  classifyComment,
  shieldKindMeta,
  shieldVerdict,
  lintTemplate,
  loadTemplates,
  pickTemplate,
  saveTemplates,
  type CommentCategory,
  type ReplyTemplate,
  type ShieldKind,
} from './comment/replyTemplates';
import { TemplateDrawer } from './comment/TemplateDrawer';

/**
 * 评论区维护专区。
 *
 * 平台口径：评论接口只覆盖「广告视频」（投放素材）的评论，账号主页自然视频拿不到；
 * 平台没有删除评论，只有屏蔽（单向，无解禁接口）。
 */

interface CommentRow {
  advertiserId: string;
  accountName: string | null;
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
  /** 我们自己（视频所属快手号）发出的回复 —— 列表里已由服务端剔除，楼中楼里作回看用 */
  isSelf?: boolean;
}

interface CommentListResult {
  rows: CommentRow[];
  total: number;
  truncated: boolean;
  selfFiltered?: number;
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  fetchedAt: string;
}

interface ThreadResult {
  root: CommentRow | null;
  children: CommentRow[];
}

const QUICK_REPLIES = [
  '感谢支持，我们会继续努力！',
  '感谢反馈，已记录并同步给相关同学～',
  '您好，方便私信我们详细说明一下情况吗？',
];

const timeText = (ms: number) => (ms ? dayjs(ms).format('MM-DD HH:mm') : '—');

/** 行标识：同一评论可能被多个账户覆盖，主账户 + 评论 ID 唯一定位一行 */
const rowKeyOf = (r: CommentRow) => `${r.advertiserId}-${r.commentId}`;

export default function CommentCenterPage() {
  const { message, modal } = App.useApp();

  const { data: accounts } = useQuery<AccountSummary[]>({
    queryKey: ['oauth-accounts'],
    queryFn: () => api.get<AccountSummary[]>('/api/oauth/accounts'),
  });

  // 只统计「账户本身启用 + 授权凭证可用」的账户
  const usable = useMemo(
    () =>
      (accounts ?? []).filter(
        (a) => a.status === 'ACTIVE' && (a.grantStatus === 'ACTIVE' || a.grantStatus === 'REFRESHING'),
      ),
    [accounts],
  );
  const readOnlySet = useMemo(() => new Set(usable.filter((a) => a.readOnly).map((a) => a.advertiserId)), [usable]);

  const [accountIds, setAccountIds] = useState<string[] | null>(null);
  // 账户列表加载完默认全选（「全部在投账户」口径）
  useEffect(() => {
    if (accountIds === null && usable.length > 0) setAccountIds(usable.map((a) => a.advertiserId));
  }, [usable, accountIds]);

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(6, 'day'), dayjs()]);
  /** 处理状态：未回复 / 已回复 都只看「未隐藏」的；已屏蔽单独一档（原来的「全部状态」下拉已合并到这里） */
  const [replyStatus, setReplyStatus] = useState<'all' | 'unreplied' | 'replied' | 'shielded'>('all');
  /** 默认只看一级评论（二级评论多是楼中楼里的追问，混在列表里噪音大） */
  const [level, setLevel] = useState<'all' | '1' | '2'>('1');
  const [keyword, setKeyword] = useState('');
  const [photoQuery, setPhotoQuery] = useState('');

  // 过滤条件防抖：账户多选时避免每点一下就扇出一轮请求
  const [applied, setApplied] = useState<{
    ids: string[];
    from: number;
    to: number;
    reply: number | undefined;
    level: number | undefined;
    shield: number | undefined;
    keyword: string;
    photo: string;
  } | null>(null);

  useEffect(() => {
    if (!accountIds) return;
    const t = setTimeout(() => {
      const shieldedOnly = replyStatus === 'shielded';
      setApplied({
        ids: accountIds,
        from: range[0].startOf('day').valueOf(),
        to: range[1].endOf('day').valueOf(),
        // 已屏蔽档不带 reply_status；未回复/已回复都强制 shield_status=1，避免已屏蔽的混进来
        reply: shieldedOnly || replyStatus === 'all' ? undefined : replyStatus === 'unreplied' ? 1 : 2,
        level: level === 'all' ? undefined : Number(level),
        shield: shieldedOnly ? 2 : replyStatus === 'all' ? undefined : 1,
        keyword: keyword.trim(),
        photo: photoQuery.trim(),
      });
    }, 350);
    return () => clearTimeout(t);
  }, [accountIds, range, replyStatus, level, keyword, photoQuery]);

  const queryKey = applied
    ? ['comments', applied.ids.join(','), applied.from, applied.to, applied.reply, applied.level, applied.shield, applied.keyword, applied.photo]
    : ['comments', 'idle'];

  const { data, isFetching, refetch } = useQuery<CommentListResult>({
    queryKey,
    queryFn: () =>
      api.post<CommentListResult>('/api/comment/list', {
        advertiserIds: applied!.ids,
        startTime: applied!.from,
        endTime: applied!.to,
        replyStatus: applied!.reply,
        commentLevel: applied!.level,
        shieldStatus: applied!.shield,
        keyword: applied!.keyword || undefined,
        photoQueryValue: applied!.photo || undefined,
      }),
    enabled: Boolean(applied && applied.ids.length > 0),
    staleTime: 30_000,
  });

  // 兜底再剔一遍「我们自己发的回复」：老后端 / 缓存数据里可能还带着
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => !r.isSelf), [data]);
  const stats = useMemo(
    () => ({
      total: rows.length,
      unreplied: rows.filter((r) => r.replyStatus === 1 && r.shieldStatus !== 2).length,
      shielded: rows.filter((r) => r.shieldStatus === 2).length,
      accounts: new Set(rows.flatMap((r) => r.advertiserIds)).size,
    }),
    [rows],
  );

  /* ---------------- 回复模板 ---------------- */

  const [templates, setTemplates] = useState<ReplyTemplate[]>(loadTemplates);
  const [templateOpen, setTemplateOpen] = useState(false);
  const updateTemplates = (list: ReplyTemplate[]) => {
    setTemplates(list);
    saveTemplates(list);
  };

  /** 评论类型筛选（本地过滤，不再请求平台） */
  const [catFilter, setCatFilter] = useState<'all' | CommentCategory>('all');

  const filteredRows = useMemo(
    () => (catFilter === 'all' ? rows : rows.filter((r) => classifyComment(r.content).category === catFilter)),
    [rows, catFilter],
  );

  /* ---------------- 批量选择 ---------------- */

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const keySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  /** 选中的行（按当前可见数据回捞，翻页/刷新后自动丢掉已不存在的 key） */
  const selectedRows = useMemo(() => filteredRows.filter((r) => keySet.has(rowKeyOf(r))), [filteredRows, keySet]);

  // 切类型筛选后清空勾选，避免"看不见的行还在被批量操作"
  useEffect(() => {
    setSelectedKeys([]);
  }, [catFilter]);

  const rowSelection = {
    selectedRowKeys: selectedKeys,
    onChange: (keys: Key[]) => setSelectedKeys(keys.map(String)),
    /** 翻页、筛选后已勾的仍保留 */
    preserveSelectedRowKeys: true,
    /** 代投只读账户的评论不能改，直接禁勾 */
    getCheckboxProps: (r: CommentRow) => ({ disabled: readOnlySet.has(r.advertiserId) }),
    columnWidth: 36,
    fixed: true as const,
  };

  const [batchBusy, setBatchBusy] = useState(false);

  /** 真正下发批量屏蔽（按账户分组由服务端处理），返回是否全部成功 */
  async function runShieldBatch(targets: CommentRow[]): Promise<void> {
    setBatchBusy(true);
    try {
      const res = await api.post<{
        shielded: number;
        requested: number;
        failures: Array<{ advertiserId: string; count: number; message: string }>;
      }>('/api/comment/shield-batch', {
        items: targets.map((r) => ({
          advertiserId: r.advertiserId,
          commentId: r.commentId,
          photoId: r.photoId,
        })),
      });
      if (res.failures?.length) {
        modal.warning({
          title: `已屏蔽 ${res.shielded} 条，${res.failures.length} 个账户失败`,
          content: (
            <div style={{ fontSize: 13 }}>
              {res.failures.map((f) => (
                <div key={f.advertiserId}>
                  {f.advertiserId}（{f.count} 条）：{f.message}
                </div>
              ))}
            </div>
          ),
        });
      } else {
        message.success(`已屏蔽 ${res.shielded} 条评论`);
      }
      setSelectedKeys([]);
      await refetch();
      if (thread) void loadThread(thread, true);
    } finally {
      setBatchBusy(false);
    }
  }

  /** 批量屏蔽：跳过已屏蔽的，按账户分组由服务端下发 */
  const doBatchShield = () => {
    const targets = selectedRows.filter((r) => r.shieldStatus !== 2);
    const skipped = selectedRows.length - targets.length;
    if (targets.length === 0) {
      message.info('选中的评论都已被屏蔽');
      return;
    }
    modal.confirm({
      title: `确认屏蔽选中的 ${targets.length} 条评论？`,
      width: 520,
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.7 }}>
          <div style={{ maxHeight: 150, overflow: 'auto', marginBottom: 8, color: 'rgba(128,128,128,.95)' }}>
            {targets.slice(0, 8).map((r) => (
              <div key={rowKeyOf(r)}>
                {r.nickname || '匿名用户'}：{r.content || '[表情/图片]'}
              </div>
            ))}
            {targets.length > 8 && <div>… 等共 {targets.length} 条</div>}
          </div>
          {skipped > 0 && <div style={{ marginBottom: 6 }}>已跳过 {skipped} 条已屏蔽的评论。</div>}
          <div>
            涉及 {new Set(targets.map((r) => r.advertiserId)).size} 个账户。<b>屏蔽后不可撤销</b>
            ——平台没有取消屏蔽的接口。
          </div>
        </div>
      ),
      okText: '确认屏蔽',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await runShieldBatch(targets);
        } catch (err) {
          message.error(explainError(err));
          throw err;
        }
      },
    });
  };

  /* ---------------- 一键屏蔽负向 ---------------- */

  /** 一键屏蔽弹窗 */
  const [negativeOpen, setNegativeOpen] = useState(false);

  /**
   * 待屏蔽候选：未屏蔽 + 非代投只读 + 命中负向规则。
   * 平台接口不返回「负面」标记（只有后台 UI 才有该筛选项），所以这里用本地规则近似：
   * 负面差评 / 同行引流 / 辱骂攻击 / 灰产诈骗 / 联系方式外链 / 维权举报。
   */
  const negativeCandidates = useMemo(
    () =>
      rows.filter(
        (r) => r.shieldStatus !== 2 && !readOnlySet.has(r.advertiserId) && shieldVerdict(r.content).kind !== null,
      ),
    [rows, readOnlySet],
  );

  /** 按细分类型分组，弹窗里逐类展示（让人先核对再点确认） */
  const negativeGroups = useMemo(() => {
    const map = new Map<ShieldKind, CommentRow[]>();
    for (const r of negativeCandidates) {
      const kind = shieldVerdict(r.content).kind;
      if (!kind) continue;
      const arr = map.get(kind);
      if (arr) arr.push(r);
      else map.set(kind, [r]);
    }
    return SHIELD_KINDS.filter((k) => map.has(k.key)).map((k) => ({ meta: k, rows: map.get(k.key)! }));
  }, [negativeCandidates]);

  /* ---------------- 批量回复 ---------------- */

  const [batchReplyOpen, setBatchReplyOpen] = useState(false);
  const [batchReplyText, setBatchReplyText] = useState('');
  /** same = 整批同一段文案；auto = 每条按评论类型套对应模板 */
  const [batchMode, setBatchMode] = useState<'same' | 'auto'>('auto');

  /** 自动匹配模式下的预览：每类多少条、会用哪条模板 */
  const batchPreview = useMemo(() => {
    const map = new Map<CommentCategory, { count: number; tpl: ReplyTemplate | null }>();
    for (const r of selectedRows) {
      const cat = classifyComment(r.content).category;
      const cur = map.get(cat) ?? { count: 0, tpl: pickTemplate(templates, cat) };
      cur.count += 1;
      cur.tpl = pickTemplate(templates, cat);
      map.set(cat, cur);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].count - a[1].count);
  }, [selectedRows, templates]);

  const batchRisky = batchPreview.filter(([, v]) => v.tpl && !lintTemplate(v.tpl.content).ok).length;

  const submitBatchReply = async () => {
    // 负向 / 同行引流不在评论区纠缠：直接跳过，交给「批量屏蔽」
    const targets = selectedRows.filter((r) => shieldVerdict(r.content).kind === null);
    const skippedNegative = selectedRows.length - targets.length;
    if (targets.length === 0) {
      message.warning('选中的都是负向/同行引流评论，这类不回复，建议直接「批量屏蔽」');
      return;
    }
    if (skippedNegative > 0) message.info(`已跳过 ${skippedNegative} 条负向/同行引流评论（这类走屏蔽，不回复）`);

    // 两种模式：整批同一段文案 / 每条按自身类型套模板（更自然，也不会被一眼看出批量）
    let items: Array<{ row: CommentRow; content: string }> = [];
    if (batchMode === 'auto') {
      const missing: string[] = [];
      for (const r of targets) {
        const tpl = pickTemplate(templates, classifyComment(r.content).category);
        if (tpl) items.push({ row: r, content: tpl.content });
        else missing.push(r.commentId);
      }
      if (items.length === 0) {
        message.warning('没有可用模板：请先在「回复模板」里启用至少一条模板（含「其他」兜底）');
        return;
      }
      if (missing.length > 0) message.info(`跳过 ${missing.length} 条没有匹配模板的评论`);
    } else {
      const text = batchReplyText.trim();
      if (!text) {
        message.warning('回复内容不能为空');
        return;
      }
      items = targets.map((r) => ({ row: r, content: text }));
    }

    setBatchBusy(true);
    try {
      const res = await api.post<{
        results: Array<{ advertiserId: string; commentId: string; ok: boolean; message?: string }>;
        ok: number;
        total: number;
      }>('/api/comment/reply-batch', {
        items: items.map(({ row, content }) => ({
          advertiserId: row.advertiserId,
          commentId: row.commentId,
          photoId: row.photoId,
          photoAuthorId: row.photoAuthorId,
          replyToUserId: row.authorId,
          content,
        })),
      });
      if (res.ok === res.total) {
        message.success(`已回复 ${res.ok} 条评论`);
      } else {
        theFailed(res.results);
      }
      setBatchReplyOpen(false);
      setBatchReplyText('');
      setSelectedKeys([]);
      await refetch();
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setBatchBusy(false);
    }
  };

  /** 批量回复的部分失败明细 */
  const theFailed = (list: Array<{ commentId: string; ok: boolean; message?: string }>) => {
    const bad = list.filter((r) => !r.ok);
    modal.warning({
      title: `${list.length - bad.length} 条成功、${bad.length} 条失败`,
      content: (
        <div style={{ fontSize: 13, maxHeight: 200, overflow: 'auto' }}>
          {bad.slice(0, 10).map((r) => (
            <div key={r.commentId}>
              {r.commentId}：{r.message ?? '平台未确认成功'}
            </div>
          ))}
          {bad.length > 10 && <div>… 等共 {bad.length} 条</div>}
        </div>
      ),
    });
  };

  /* ---------------- 一键回复（当前筛选范围内全量，按类型套模板） ---------------- */

  const [quickAllOpen, setQuickAllOpen] = useState(false);
  const [quickAllBusy, setQuickAllBusy] = useState(false);

  /** 发一条回复（单条/一键共用） */
  const sendReplyOne = async (row: CommentRow, content: string): Promise<boolean> => {
    const res = await api.post<{ results: Array<{ commentId: string; ok: boolean; message?: string }> }>(
      '/api/comment/reply',
      {
        advertiserId: row.advertiserId,
        items: [
          {
            commentId: row.commentId,
            photoId: row.photoId,
            photoAuthorId: row.photoAuthorId,
            replyToUserId: row.authorId,
            content: content.trim(),
          },
        ],
      },
    );
    const r = res.results[0];
    if (r?.ok) {
      message.success('回复已发布');
      await refetch();
      if (thread) void loadThread(thread, true);
      return true;
    }
    message.error(`回复失败：${r?.message ?? '平台未确认成功'}`);
    return false;
  };

  /**
   * 一键回复的目标：当前筛选结果里「还没回复、没被屏蔽、不是只读账户、不是负向/同行引流」的评论。
   * 负向与同行引流不在这里纠缠 —— 交给「一键屏蔽负向」。
   */
  const quickAllTargets = useMemo(
    () =>
      filteredRows.filter(
        (r) =>
          r.replyStatus !== 2 &&
          r.shieldStatus !== 2 &&
          !readOnlySet.has(r.advertiserId) &&
          shieldVerdict(r.content).kind === null,
      ),
    [filteredRows, readOnlySet],
  );

  /** 本次会被跳过的明细（弹窗里如实说明，避免「为什么只回了 N 条」的疑惑） */
  const quickAllSkipped = useMemo(
    () => ({
      blocked: filteredRows.filter((r) => r.shieldStatus !== 2 && shieldVerdict(r.content).kind !== null).length,
      shielded: filteredRows.filter((r) => r.shieldStatus === 2).length,
      replied: filteredRows.filter((r) => r.replyStatus === 2 && r.shieldStatus !== 2).length,
      readOnly: filteredRows.filter((r) => readOnlySet.has(r.advertiserId) && r.shieldStatus !== 2).length,
    }),
    [filteredRows, readOnlySet],
  );

  /** 分类分布：每类多少条、用哪条模板 */
  const quickAllPreview = useMemo(() => {
    const map = new Map<CommentCategory, { count: number; tpl: ReplyTemplate | null }>();
    for (const r of quickAllTargets) {
      const cat = classifyComment(r.content).category;
      const cur = map.get(cat) ?? { count: 0, tpl: pickTemplate(templates, cat) };
      cur.count += 1;
      cur.tpl = pickTemplate(templates, cat);
      map.set(cat, cur);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].count - a[1].count);
  }, [quickAllTargets, templates]);

  const quickAllMissingTpl = quickAllTargets.length - quickAllPreview.reduce((n, [, v]) => n + (v.tpl ? v.count : 0), 0);
  const quickAllRisky = quickAllPreview.filter(([, v]) => v.tpl && !lintTemplate(v.tpl.content).ok).length;

  const openQuickAll = () => {
    if (quickAllTargets.length === 0) {
      message.info('当前筛选范围内没有待回复的评论（负向/同行引流不自动回复，可先切到「未回复」看看）');
      return;
    }
    setQuickAllOpen(true);
  };

  /** 一次性回复当前范围内的待回复评论：分类 → 套该类模板 → 批量下发 */
  const submitQuickAll = async () => {
    const items: Array<{ row: CommentRow; content: string }> = [];
    for (const r of quickAllTargets) {
      const tpl = pickTemplate(templates, classifyComment(r.content).category);
      if (tpl) items.push({ row: r, content: tpl.content });
    }
    if (items.length === 0) {
      message.warning('没有可用模板：请先在「回复模板」里启用至少一条模板（含「其他」兜底）');
      return;
    }
    setQuickAllBusy(true);
    try {
      const res = await api.post<{
        results: Array<{ advertiserId: string; commentId: string; ok: boolean; message?: string }>;
        ok: number;
        total: number;
      }>('/api/comment/reply-batch', {
        items: items.map(({ row, content }) => ({
          advertiserId: row.advertiserId,
          commentId: row.commentId,
          photoId: row.photoId,
          photoAuthorId: row.photoAuthorId,
          replyToUserId: row.authorId,
          content,
        })),
      });
      if (res.ok === res.total) {
        message.success(`已回复 ${res.ok} 条评论`);
      } else {
        theFailed(res.results);
      }
      setQuickAllOpen(false);
      await refetch();
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setQuickAllBusy(false);
    }
  };

  /* ---------------- 回复 ---------------- */

  const [replyTarget, setReplyTarget] = useState<{ row: CommentRow; toUserId: string; toCommentId: string } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const openReply = (row: CommentRow, target?: CommentRow) => {
    const t = target ?? row;
    setReplyTarget({ row, toUserId: t.authorId, toCommentId: t.commentId });
    // 预填该评论类型的模板，用户可以直接改（改完再发，比从空白写快）
    const tpl = pickTemplate(templates, classifyComment(row.content).category);
    setReplyText(tpl?.content ?? '');
  };

  const submitReply = async () => {
    if (!replyTarget) return;
    const text = replyText.trim();
    if (!text) {
      message.warning('回复内容不能为空');
      return;
    }
    const lint = lintTemplate(text);
    if (!lint.ok) {
      const go = await new Promise<boolean>((resolve) => {
        modal.confirm({
          title: '这段回复命中风险词',
          content: (
            <div style={{ fontSize: 13, lineHeight: 1.7 }}>
              检测到：{lint.issues.join('、')}。
              <br />
              平台审核标准同样约束评论区互动，引导下载、留联系方式、外链都可能被处理。确定还要发？
            </div>
          ),
          okText: '仍然发送',
          okButtonProps: { danger: true },
          cancelText: '回去改',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!go) return;
    }
    setReplyBusy(true);
    try {
      const ok = await sendReplyOne(
        { ...replyTarget.row, commentId: replyTarget.toCommentId, authorId: replyTarget.toUserId },
        text,
      );
      if (ok) {
        setReplyTarget(null);
        setReplyText('');
      }
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setReplyBusy(false);
    }
  };

  /* ---------------- 屏蔽 / 置顶 ---------------- */

  const doShield = (row: CommentRow) => {
    modal.confirm({
      title: '确认屏蔽这条评论？',
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.7 }}>
          <div style={{ marginBottom: 6, color: 'rgba(128,128,128,.9)' }}>
            {row.nickname}：{row.content || '[表情/图片]'}
          </div>
          <b>屏蔽后不可撤销</b>——平台没有取消屏蔽的接口，只能到磁力引擎后台人工处理。
        </div>
      ),
      okText: '确认屏蔽',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await api.post('/api/comment/shield', {
            advertiserId: row.advertiserId,
            items: [{ commentId: row.commentId, photoId: row.photoId }],
          });
          message.success('已屏蔽');
          await refetch();
          if (thread) void loadThread(thread, true);
        } catch (err) {
          message.error(explainError(err));
          throw err;
        }
      },
    });
  };

  const doTop = async (row: CommentRow) => {
    try {
      await api.post('/api/comment/top', {
        advertiserId: row.advertiserId,
        commentId: row.commentId,
        photoId: row.photoId,
        top: !row.isTop,
      });
      message.success(row.isTop ? '已取消置顶' : '已置顶');
      await refetch();
    } catch (err) {
      message.error(explainError(err));
    }
  };

  /* ---------------- 楼中楼 ---------------- */

  const [thread, setThread] = useState<CommentRow | null>(null);
  const [threadData, setThreadData] = useState<ThreadResult | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);

  async function loadThread(row: CommentRow, silent = false) {
    if (!silent) {
      setThreadLoading(true);
      setThreadData(null);
    }
    try {
      const d = await api.post<ThreadResult>('/api/comment/tree', {
        advertiserId: row.advertiserId,
        commentId: row.commentId,
      });
      setThreadData(d);
    } catch (err) {
      if (!silent) message.error(explainError(err));
    } finally {
      if (!silent) setThreadLoading(false);
    }
  }

  const openThread = (row: CommentRow) => {
    setThread(row);
    void loadThread(row);
  };

  /* ---------------- 表格 ---------------- */

  const columns: ColumnsType<CommentRow> = [
    {
      title: '广告账户',
      key: 'account',
      width: 180,
      fixed: 'left',
      render: (_, r) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ fontSize: 12 }}>
            {r.accountName ?? '未命名账户'}
            {r.advertiserIds.length > 1 && (
              <Tooltip title={`同一评论在 ${r.advertiserIds.length} 个账户下出现：${r.accountNames.join('、')}`}>
                <Tag style={{ marginLeft: 6, transform: 'scale(.85)' }}>{r.advertiserIds.length} 户</Tag>
              </Tooltip>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(128,128,128,.75)' }}>{r.advertiserId}</div>
        </div>
      ),
    },
    {
      title: '评论',
      key: 'content',
      width: 420,
      render: (_, r) => (
        <div style={{ lineHeight: 1.5 }}>
          <div style={{ fontSize: 12, color: 'rgba(128,128,128,.95)' }}>
            {r.nickname || '匿名用户'}
            {r.level === 2 && <Tag style={{ marginLeft: 6, transform: 'scale(.85)' }}>二级</Tag>}
          </div>
          <div style={{ fontSize: 13, wordBreak: 'break-word' }}>
            {r.content || (r.emotionUrl ? <img src={r.emotionUrl} alt="表情" style={{ height: 22 }} /> : '[无文字内容]')}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(128,128,128,.7)' }}>{timeText(r.postTime)}</div>
        </div>
      ),
    },
    {
      title: '类型',
      key: 'category',
      width: 100,
      render: (_, r) => {
        const cls = classifyComment(r.content);
        const verdict = shieldVerdict(r.content);
        const meta = verdict.kind ? shieldKindMeta(verdict.kind) : categoryMeta(cls.category);
        return (
          <Tooltip
            title={
              verdict.kind
                ? `${meta.label}：${meta.hint}（命中 ${verdict.hits.join('、') || '规则'}）· 这类评论区不回复，建议屏蔽`
                : cls.hits.length
                  ? `命中关键词：${cls.hits.join('、')}`
                  : '未命中关键词，走「其他」兜底模板'
            }
          >
            <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
              {meta.label}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '视频',
      key: 'photo',
      width: 190,
      render: (_, r) => (
        <Tooltip title={`photo_id: ${r.photoId}`}>
          <span style={{ fontSize: 12, wordBreak: 'break-all' }}>{r.photoName ?? r.photoId}</span>
        </Tooltip>
      ),
    },
    { title: '点赞', dataIndex: 'favNum', width: 70, align: 'right' },
    {
      title: '状态',
      key: 'status',
      width: 150,
      render: (_, r) => (
        <Space size={4} wrap>
          {r.shieldStatus === 2 ? <Tag color="default">已屏蔽</Tag> : r.replyStatus === 2 ? <Tag color="green">已回复</Tag> : <Tag color="orange">未回复</Tag>}
          {r.isTop && <Tag color="blue">置顶</Tag>}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'op',
      width: 220,
      render: (_, r) => {
        const readOnly = readOnlySet.has(r.advertiserId);
        // 已屏蔽的评论用户看不到，回复没有意义
        const shielded = r.shieldStatus === 2;
        return (
          <Space size={2} wrap>
            <Tooltip title={readOnly ? '代投白名单账户只读' : shielded ? '已屏蔽，无需回复' : '手写回复'}>
              <Button
                size="small"
                type="link"
                icon={<MessageOutlined />}
                disabled={readOnly || shielded}
                onClick={() => openReply(r)}
              >
                回复
              </Button>
            </Tooltip>
            <Button size="small" type="link" onClick={() => openThread(r)}>
              楼中楼
            </Button>
            <Tooltip title={r.shieldStatus === 2 ? '已屏蔽' : readOnly ? '代投白名单账户只读' : '屏蔽（不可撤销）'}>
              <Button
                size="small"
                type="link"
                danger
                icon={<DeleteOutlined />}
                disabled={readOnly || r.shieldStatus === 2}
                onClick={() => doShield(r)}
              />
            </Tooltip>
            <Tooltip title={readOnly ? '代投白名单账户只读' : r.isTop ? '取消置顶' : '置顶'}>
              <Button
                size="small"
                type="link"
                icon={<PushpinOutlined />}
                disabled={readOnly}
                onClick={() => void doTop(r)}
              />
            </Tooltip>
          </Space>
        );
      },
    },
  ];

  const accountOptions = usable.map((a) => ({
    value: a.advertiserId,
    label: `${a.accountName ?? '未命名'}（${a.advertiserId}）${a.readOnly ? ' · 只读' : ''}`,
  }));

  return (
    <div>
      <div className="page-header">
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            <CommentOutlined style={{ marginRight: 8 }} />
            评论区维护
          </Typography.Title>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            只覆盖广告视频（投放素材）的评论；平台无「删除评论」，屏蔽为单向操作
          </Typography.Text>
        </div>
        <Space size={6}>
          <Button icon={<SettingOutlined />} onClick={() => setTemplateOpen(true)}>
            回复模板
          </Button>
          <Tooltip title="按评论类型自动套模板，回复当前筛选范围内所有未回复的评论（负向/同行引流会跳过，走屏蔽）">
            <Button type="primary" icon={<ThunderboltOutlined />} onClick={openQuickAll}>
              一键回复{quickAllTargets.length > 0 ? `（${quickAllTargets.length}）` : ''}
            </Button>
          </Tooltip>
          <Tooltip title="负面 + 同行引流 + 竞品拉踩 + 辱骂 + 灰产 + 外链刷屏 + 维权举报，一次性筛出来屏蔽（可先核对清单）">
            <Button
              danger
              icon={<DeleteOutlined />}
              onClick={() => {
                if (negativeCandidates.length === 0) {
                  message.info('当前筛选范围内没有需要屏蔽的负向评论（已屏蔽的不会重复处理）');
                  return;
                }
                setNegativeOpen(true);
              }}
            >
              一键屏蔽负向{negativeCandidates.length > 0 ? `（${negativeCandidates.length}）` : ''}
            </Button>
          </Tooltip>
          <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => void refetch()}>
            刷新
          </Button>
        </Space>
      </div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap size={[8, 8]}>
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            style={{ minWidth: 320 }}
            placeholder="选择广告账户（默认全部在投账户）"
            value={accountIds ?? []}
            options={accountOptions}
            onChange={(v) => setAccountIds(v)}
          />
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            presets={quickPresets()}
            onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
          />
          <Segmented
            value={replyStatus}
            onChange={(v) => setReplyStatus(v as typeof replyStatus)}
            options={[
              { label: '全部', value: 'all' },
              { label: '未回复', value: 'unreplied' },
              { label: '已回复', value: 'replied' },
              { label: '已屏蔽', value: 'shielded' },
            ]}
          />
          <Select
            style={{ width: 118 }}
            value={level}
            onChange={setLevel}
            options={[
              { label: '全部层级', value: 'all' },
              { label: '一级评论', value: '1' },
              { label: '二级评论', value: '2' },
            ]}
          />
          <Select
            style={{ width: 132 }}
            value={catFilter}
            onChange={setCatFilter}
            options={[
              { label: '全部类型', value: 'all' },
              ...CATEGORIES.map((c) => ({ label: c.label, value: c.key })),
            ]}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 190 }}
            placeholder="搜索评论内容"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Input
            allowClear
            style={{ width: 180 }}
            placeholder="视频 ID / 名称"
            value={photoQuery}
            onChange={(e) => setPhotoQuery(e.target.value)}
          />
        </Space>
      </Card>

      <div className="metric-grid" style={{ marginBottom: 12 }}>
        <Card size="small">
          <Statistic title="评论数" value={stats.total} />
        </Card>
        <Card size="small">
          <Statistic title="未回复" value={stats.unreplied} valueStyle={{ color: '#D9822B' }} />
        </Card>
        <Card size="small">
          <Statistic title="已屏蔽" value={stats.shielded} />
        </Card>
        <Card size="small">
          <Statistic title="覆盖账户" value={stats.accounts} suffix={`/ ${accountIds?.length ?? 0}`} />
        </Card>
      </div>

      {data?.failures?.length ? (
        <Card size="small" style={{ marginBottom: 12, borderColor: '#E24B4A' }}>
          <Typography.Text type="danger" style={{ fontSize: 12 }}>
            以下 {data.failures.length} 个账户拉取失败：
            {data.failures.map((f) => ` ${f.accountName ?? f.advertiserId}（${f.message}）`).join('；')}
          </Typography.Text>
        </Card>
      ) : null}

      {data?.truncated && (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
          单账户最多取最近 300 条，已截断；可缩小时间范围查看更多。
        </Typography.Text>
      )}

      {Boolean(data?.selfFiltered) && (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
          已自动过滤 {data!.selfFiltered} 条本账号发出的回复（自己回自己的不用处理，楼中楼里可回看）。
        </Typography.Text>
      )}

      {/* 批量操作工具条：勾选后出现 */}
      {selectedRows.length > 0 && (
        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            flexWrap: 'wrap',
            marginBottom: 8,
            padding: '6px 10px',
            borderRadius: 8,
            background: 'rgba(83,74,183,.06)',
          }}
        >
          <Typography.Text style={{ fontSize: 12 }}>已选 {selectedRows.length} 条评论</Typography.Text>
          <Button size="small" danger icon={<DeleteOutlined />} loading={batchBusy} onClick={doBatchShield}>
            批量屏蔽
          </Button>
          <Button size="small" type="primary" icon={<MessageOutlined />} loading={batchBusy} onClick={() => setBatchReplyOpen(true)}>
            批量回复
          </Button>
          <Button size="small" type="text" onClick={() => setSelectedKeys([])}>
            取消选择
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            勾选跨页保留；代投只读账户的评论不可勾选
          </Typography.Text>
        </div>
      )}

      <Table<CommentRow>
        rowKey={rowKeyOf}
        size="small"
        columns={columns}
        dataSource={filteredRows}
        loading={isFetching}
        rowSelection={rowSelection}
        locale={{ emptyText: <Empty description={catFilter === 'all' ? '这个时间范围内没有评论' : '该类型下没有评论'} /> }}
        pagination={{ pageSize: 50, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
        scroll={{ x: 1580 }}
      />

      {/* 一键回复（当前筛选范围内全量） */}
      <Modal
        open={quickAllOpen}
        width={640}
        title={`一键回复（${quickAllTargets.length} 条）`}
        okText={`确认回复 ${quickAllTargets.length} 条`}
        cancelText="取消"
        confirmLoading={quickAllBusy}
        onOk={() => void submitQuickAll()}
        onCancel={() => setQuickAllOpen(false)}
      >
        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
          <div style={{ color: 'rgba(128,128,128,.95)', marginBottom: 10 }}>
            按每条评论的类型自动套对应模板发送（不是整批发同一句，避免被一眼看出批量）。已屏蔽、已回复、代投只读账户不会重复回。
          </div>

          {quickAllPreview.map(([cat, v]) => {
            const meta = categoryMeta(cat);
            const lint = v.tpl ? lintTemplate(v.tpl.content) : null;
            return (
              <div key={cat} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                    {meta.label}
                  </Tag>
                  <b>{v.count} 条</b>
                  <span style={{ color: 'rgba(128,128,128,.95)' }}>
                    {v.tpl ? `模板：${v.tpl.name}` : '没有可用模板，这类会被跳过'}
                  </span>
                  {lint && !lint.ok && (
                    <Tag color="red" style={{ marginInlineEnd: 0 }}>
                      风险词：{lint.issues.join('、')}
                    </Tag>
                  )}
                </div>
                {v.tpl && (
                  <div
                    style={{
                      marginTop: 2,
                      paddingLeft: 2,
                      color: 'rgba(128,128,128,.95)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {v.tpl.content}
                  </div>
                )}
              </div>
            );
          })}

          <div style={{ marginTop: 4, paddingTop: 8, borderTop: '1px solid rgba(128,128,128,.18)' }}>
            本次跳过：
            {quickAllSkipped.blocked > 0 && <span>负向/同行引流 {quickAllSkipped.blocked} 条（建议走「一键屏蔽负向」）；</span>}
            {quickAllSkipped.shielded > 0 && <span>已屏蔽 {quickAllSkipped.shielded} 条；</span>}
            {quickAllSkipped.readOnly > 0 && <span>代投只读账户 {quickAllSkipped.readOnly} 条；</span>}
            {quickAllSkipped.replied > 0 && <span>已回复 {quickAllSkipped.replied} 条；</span>}
            {quickAllSkipped.blocked + quickAllSkipped.shielded + quickAllSkipped.readOnly + quickAllSkipped.replied === 0 &&
              '无'}
          </div>

          {quickAllMissingTpl > 0 && (
            <div style={{ marginTop: 6, color: '#A32D2D' }}>
              ⚠️ 有 {quickAllMissingTpl} 条没有匹配到模板（该分类未启用且无「其他」兜底），会被跳过。
            </div>
          )}
          {quickAllRisky > 0 && (
            <div style={{ marginTop: 6, color: '#A32D2D' }}>
              ⚠️ 有 {quickAllRisky} 类模板命中风险词（外链/联系方式等），可能被平台处理，建议先去「回复模板」改掉。
            </div>
          )}
        </div>
      </Modal>

      {/* 一键屏蔽负向 */}
      <Modal
        open={negativeOpen}
        width={640}
        title={`一键屏蔽负向评论（${negativeCandidates.length} 条）`}
        okText={`确认屏蔽 ${negativeCandidates.length} 条`}
        okButtonProps={{ danger: true }}
        cancelText="取消"
        confirmLoading={batchBusy}
        onOk={async () => {
          try {
            await runShieldBatch(negativeCandidates);
            setNegativeOpen(false);
          } catch (err) {
            message.error(explainError(err));
            throw err;
          }
        }}
        onCancel={() => setNegativeOpen(false)}
      >
        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
          <div style={{ color: 'rgba(128,128,128,.95)', marginBottom: 10 }}>
            平台接口（comment/list）不返回「负面」标记——磁力引擎后台的「评论类型=负面」是平台内部模型，MAPI
            取不到。所以下面是本地规则筛出的候选，请先核对再确认。
          </div>
          {negativeGroups.map(({ meta, rows: groupRows }) => (
            <div key={meta.key} style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                  {meta.label}
                </Tag>
                <span>× {groupRows.length}</span>
                <span style={{ color: 'rgba(128,128,128,.95)' }}>{meta.hint}</span>
              </div>
              <div style={{ marginLeft: 4, color: 'rgba(128,128,128,.9)' }}>
                {groupRows.slice(0, 3).map((r) => (
                  <div key={rowKeyOf(r)}>
                    · {r.nickname || '匿名用户'}：{String(r.content).slice(0, 28) || '[无文字内容]'}
                  </div>
                ))}
                {groupRows.length > 3 && <div>· … 等 {groupRows.length} 条</div>}
              </div>
            </div>
          ))}
          <div style={{ marginTop: 6, borderTop: '1px solid rgba(128,128,128,.2)', paddingTop: 6 }}>
            涉及 {new Set(negativeCandidates.map((r) => r.advertiserId)).size} 个账户；已排除「已屏蔽」与代投只读账户。
            <b>屏蔽后不可撤销</b>——平台没有取消屏蔽的接口。
          </div>
        </div>
      </Modal>

      {/* 批量回复弹窗 */}
      <Modal
        open={batchReplyOpen}
        title={`批量回复 ${selectedRows.length} 条评论`}
        okText="全部发布"
        cancelText="取消"
        confirmLoading={batchBusy}
        onOk={() => void submitBatchReply()}
        onCancel={() => setBatchReplyOpen(false)}
        width={560}
      >
        <Segmented
          value={batchMode}
          onChange={(v) => setBatchMode(v as 'same' | 'auto')}
          options={[
            { label: '按类型自动匹配', value: 'auto' },
            { label: '统一文案', value: 'same' },
          ]}
          style={{ marginBottom: 10 }}
        />

        {batchMode === 'auto' ? (
          <div style={{ fontSize: 12, lineHeight: 1.7 }}>
            <div style={{ color: 'rgba(128,128,128,.95)', marginBottom: 8 }}>
              每条评论按自动识别的类型挑对应模板发送，不同评论话术不同，观感更自然。
            </div>
            {batchPreview.map(([cat, v]) => {
              const meta = categoryMeta(cat);
              const lint = v.tpl ? lintTemplate(v.tpl.content) : { ok: true, issues: [] as string[] };
              return (
                <div key={cat} style={{ display: 'flex', gap: 6, alignItems: 'baseline', marginBottom: 4 }}>
                  <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                    {meta.label}
                  </Tag>
                  <span>× {v.count}</span>
                  <span style={{ color: 'rgba(128,128,128,.95)' }}>
                    {v.tpl ? `用「${v.tpl.name}」` : '无可用模板，将跳过'}
                  </span>
                  {v.tpl && !lint.ok && <span style={{ color: '#A32D2D' }}>⚠️ 模板含风险词</span>}
                </div>
              );
            })}
            {batchRisky > 0 && (
              <div style={{ marginTop: 8, color: '#A32D2D' }}>
                有 {batchRisky} 类模板命中风险词（引导下载/留联系方式/外链），发出去可能被平台处理，建议先改模板。
              </div>
            )}
          </div>
        ) : (
          <>
            <div style={{ marginBottom: 8, fontSize: 12, color: 'rgba(128,128,128,.95)' }}>
              同一段文案会逐条回复给选中的评论（按平台上限分批下发，逐条核对结果）。
            </div>
            <Space wrap size={6} style={{ marginBottom: 8 }}>
              {QUICK_REPLIES.map((t) => (
                <Tag key={t} style={{ cursor: 'pointer' }} onClick={() => setBatchReplyText(t)}>
                  {t}
                </Tag>
              ))}
            </Space>
            <Input.TextArea
              rows={4}
              maxLength={300}
              showCount
              value={batchReplyText}
              onChange={(e) => setBatchReplyText(e.target.value)}
              placeholder="输入统一回复内容（平台限制 300 字内；不要出现微信/QQ/外链/二维码）"
            />
          </>
        )}
      </Modal>

      {/* 回复弹窗 */}
      <Modal
        open={Boolean(replyTarget)}
        title="回复评论"
        okText="发布回复"
        cancelText="取消"
        confirmLoading={replyBusy}
        onOk={() => void submitReply()}
        onCancel={() => setReplyTarget(null)}
        width={560}
      >
        {replyTarget && (
          <>
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(128,128,128,.08)',
                marginBottom: 10,
                fontSize: 13,
                lineHeight: 1.6,
              }}
            >
              <div style={{ fontSize: 12, color: 'rgba(128,128,128,.95)' }}>{replyTarget.row.nickname}</div>
              <div>{replyTarget.row.content || '[表情/图片]'}</div>
            </div>
            <Space wrap size={6} style={{ marginBottom: 8 }}>
              {QUICK_REPLIES.map((t) => (
                <Tag key={t} style={{ cursor: 'pointer' }} onClick={() => setReplyText(t)}>
                  {t}
                </Tag>
              ))}
            </Space>
            <Input.TextArea
              rows={4}
              maxLength={300}
              showCount
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="输入回复内容（平台限制 300 字内）"
            />
          </>
        )}
      </Modal>

      {/* 楼中楼抽屉 */}
      <Drawer
        open={Boolean(thread)}
        width={520}
        onClose={() => setThread(null)}
        title="楼中楼"
        destroyOnClose
      >
        {threadLoading ? (
          <Spin />
        ) : threadData ? (
          <div>
            {[threadData.root, ...threadData.children].filter(Boolean).map((c, idx) => {
              const row = c as CommentRow;
              const readOnly = readOnlySet.has(row.advertiserId);
              return (
                <div
                  key={row.commentId}
                  style={{
                    padding: 10,
                    marginBottom: 8,
                    borderRadius: 8,
                    background: idx === 0 ? 'rgba(83,74,183,.06)' : 'rgba(128,128,128,.06)',
                  }}
                >
                  <div style={{ fontSize: 12, color: 'rgba(128,128,128,.95)', marginBottom: 2 }}>
                    {row.nickname || '匿名用户'} · {timeText(row.postTime)}
                    {row.isSelf && <Tag style={{ marginLeft: 6 }} color="purple">我的回复</Tag>}
                    {row.isTop && <Tag style={{ marginLeft: 6 }} color="blue">置顶</Tag>}
                    {row.shieldStatus === 2 && <Tag style={{ marginLeft: 6 }}>已屏蔽</Tag>}
                  </div>
                  <div style={{ fontSize: 13, marginBottom: 6, wordBreak: 'break-word' }}>
                    {row.content || '[无文字内容]'}
                  </div>
                  {row.isSelf ? (
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                      本账号发出的回复，无需再处理
                    </Typography.Text>
                  ) : (
                    <Space size={4}>
                      <Button size="small" type="link" disabled={readOnly} onClick={() => openReply(thread!, row)}>
                        回复这条
                      </Button>
                      <Button
                        size="small"
                        type="link"
                        danger
                        disabled={readOnly || row.shieldStatus === 2}
                        onClick={() => doShield(row)}
                      >
                        屏蔽
                      </Button>
                      {idx === 0 && (
                        <Button size="small" type="link" disabled={readOnly} onClick={() => void doTop(row)}>
                          {row.isTop ? '取消置顶' : '置顶'}
                        </Button>
                      )}
                    </Space>
                  )}
                </div>
              );
            })}
            {threadData.children.length === 0 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                这条评论下还没有回复
              </Typography.Text>
            )}
          </div>
        ) : (
          <Empty description="没有取到评论树" />
        )}
      </Drawer>

      {/* 回复模板管理 */}
      <TemplateDrawer
        open={templateOpen}
        templates={templates}
        onClose={() => setTemplateOpen(false)}
        onChange={updateTemplates}
      />
    </div>
  );
}
