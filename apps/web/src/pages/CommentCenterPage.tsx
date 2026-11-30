import {
  CommentOutlined,
  DeleteOutlined,
  MessageOutlined,
  PushpinOutlined,
  ReloadOutlined,
  SearchOutlined,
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
}

interface CommentListResult {
  rows: CommentRow[];
  total: number;
  truncated: boolean;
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
  const [replyStatus, setReplyStatus] = useState<'all' | 'unreplied' | 'replied'>('all');
  const [level, setLevel] = useState<'all' | '1' | '2'>('all');
  const [shieldStatus, setShieldStatus] = useState<'all' | '1' | '2'>('all');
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
      setApplied({
        ids: accountIds,
        from: range[0].startOf('day').valueOf(),
        to: range[1].endOf('day').valueOf(),
        reply: replyStatus === 'all' ? undefined : replyStatus === 'unreplied' ? 1 : 2,
        level: level === 'all' ? undefined : Number(level),
        shield: shieldStatus === 'all' ? undefined : Number(shieldStatus),
        keyword: keyword.trim(),
        photo: photoQuery.trim(),
      });
    }, 350);
    return () => clearTimeout(t);
  }, [accountIds, range, replyStatus, level, shieldStatus, keyword, photoQuery]);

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

  const rows = data?.rows ?? [];
  const stats = useMemo(
    () => ({
      total: rows.length,
      unreplied: rows.filter((r) => r.replyStatus === 1 && r.shieldStatus !== 2).length,
      shielded: rows.filter((r) => r.shieldStatus === 2).length,
      accounts: new Set(rows.flatMap((r) => r.advertiserIds)).size,
    }),
    [rows],
  );

  /* ---------------- 批量选择 ---------------- */

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const keySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  /** 选中的行（按当前数据回捞，翻页/刷新后自动丢掉已不存在的 key） */
  const selectedRows = useMemo(() => rows.filter((r) => keySet.has(rowKeyOf(r))), [rows, keySet]);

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
        } catch (err) {
          message.error(explainError(err));
          throw err;
        } finally {
          setBatchBusy(false);
        }
      },
    });
  };

  /* ---------------- 批量回复 ---------------- */

  const [batchReplyOpen, setBatchReplyOpen] = useState(false);
  const [batchReplyText, setBatchReplyText] = useState('');

  const submitBatchReply = async () => {
    const text = batchReplyText.trim();
    if (!text) {
      message.warning('回复内容不能为空');
      return;
    }
    const targets = selectedRows;
    if (targets.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.post<{
        results: Array<{ advertiserId: string; commentId: string; ok: boolean; message?: string }>;
        ok: number;
        total: number;
      }>('/api/comment/reply-batch', {
        items: targets.map((r) => ({
          advertiserId: r.advertiserId,
          commentId: r.commentId,
          photoId: r.photoId,
          photoAuthorId: r.photoAuthorId,
          replyToUserId: r.authorId,
          content: text,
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

  /* ---------------- 回复 ---------------- */

  const [replyTarget, setReplyTarget] = useState<{ row: CommentRow; toUserId: string; toCommentId: string } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const openReply = (row: CommentRow, target?: CommentRow) => {
    const t = target ?? row;
    setReplyTarget({ row, toUserId: t.authorId, toCommentId: t.commentId });
    setReplyText('');
  };

  const submitReply = async () => {
    if (!replyTarget) return;
    const text = replyText.trim();
    if (!text) {
      message.warning('回复内容不能为空');
      return;
    }
    setReplyBusy(true);
    try {
      const res = await api.post<{ results: Array<{ commentId: string; ok: boolean; message?: string }> }>(
        '/api/comment/reply',
        {
          advertiserId: replyTarget.row.advertiserId,
          items: [
            {
              commentId: replyTarget.toCommentId,
              photoId: replyTarget.row.photoId,
              photoAuthorId: replyTarget.row.photoAuthorId,
              replyToUserId: replyTarget.toUserId,
              content: text,
            },
          ],
        },
      );
      const r = res.results[0];
      if (r?.ok) {
        message.success('回复已发布');
        setReplyTarget(null);
        await refetch();
        if (thread) void loadThread(thread, true);
      } else {
        message.error(`回复失败：${r?.message ?? '平台未确认成功'}`);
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
          {r.replyStatus === 2 ? <Tag color="green">已回复</Tag> : <Tag color="orange">未回复</Tag>}
          {r.shieldStatus === 2 && <Tag>已屏蔽</Tag>}
          {r.isTop && <Tag color="blue">置顶</Tag>}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'op',
      width: 230,
      render: (_, r) => {
        const readOnly = readOnlySet.has(r.advertiserId);
        return (
          <Space size={2} wrap>
            <Tooltip title={readOnly ? '代投白名单账户只读' : '回复这条评论'}>
              <Button size="small" type="link" icon={<MessageOutlined />} disabled={readOnly} onClick={() => openReply(r)}>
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
        <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => void refetch()}>
          刷新
        </Button>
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
            style={{ width: 118 }}
            value={shieldStatus}
            onChange={setShieldStatus}
            options={[
              { label: '全部状态', value: 'all' },
              { label: '未隐藏', value: '1' },
              { label: '已隐藏', value: '2' },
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
        dataSource={rows}
        loading={isFetching}
        rowSelection={rowSelection}
        locale={{ emptyText: <Empty description="这个时间范围内没有评论" /> }}
        pagination={{ pageSize: 50, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
        scroll={{ x: 1360 }}
      />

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
          placeholder="输入统一回复内容（平台限制 300 字内）"
        />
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
                    {row.isTop && <Tag style={{ marginLeft: 6 }} color="blue">置顶</Tag>}
                    {row.shieldStatus === 2 && <Tag style={{ marginLeft: 6 }}>已屏蔽</Tag>}
                  </div>
                  <div style={{ fontSize: 13, marginBottom: 6, wordBreak: 'break-word' }}>
                    {row.content || '[无文字内容]'}
                  </div>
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
    </div>
  );
}
