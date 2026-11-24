import { Space, Switch, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { hierRowKey, type HierRow } from './useHierarchy';

/* 账户明细表切到「广告组 / 创意」时的列定义。
 * 与账户表保持同一套指标口径（同源 /api/report/level），只是多了账户/计划/组归属列。
 * 状态列带启停开关（单行）——批量启停在表上方工具条，按勾选行操作。 */

export interface HierColumnOpts {
  onOpenAccount: (id: string) => void;
  /** 单行启停开关回调 */
  onToggleStatus?: (row: HierRow, action: 'RUN' | 'PAUSE') => void;
  /** 正在启停中的行 key（开关转圈禁用） */
  statusBusy?: Set<string>;
  /** 代投白名单账户：只读，禁用开关 */
  readOnlySet?: Set<string>;
}

const fmtMoney = (n: number) => n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n: number) => Math.round(n).toLocaleString('zh-CN');
const fmtPct = (n: number) => (n > 0 ? `${(n * 100).toFixed(2)}%` : '—');

const BID_TYPE_TEXT: Record<number, string> = {
  1: 'CPM',
  2: 'CPC',
  6: 'OCPC',
  10: 'OCPM',
  12: '最大转化',
};

const monoStyle: React.CSSProperties = {
  fontSize: 11,
  color: '#888780',
  fontFamily: 'ui-monospace, Consolas, monospace',
};

/** 账户名 + ID（点击进入该账户的计划/组/创意抽屉） */
function accountCell(row: HierRow, onOpenAccount: (id: string) => void) {
  return (
    <div style={{ minWidth: 0 }}>
      <div
        style={{ fontSize: 13, cursor: 'pointer', color: '#534AB7', fontWeight: 500 }}
        title="点击进入该账户，逐层查看计划 / 广告组 / 创意"
        onClick={() => onOpenAccount(row.advertiserId)}
      >
        {row.accountName ?? '未命名账户'}
      </div>
      <div style={monoStyle}>{row.advertiserId}</div>
    </div>
  );
}

/** 名称 + ID 两行（计划 / 组 / 创意通用） */
function nameCell(name: string | null, id: string | null, opts?: { bold?: boolean; tip?: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div
        style={{
          fontSize: 13,
          fontWeight: opts?.bold ? 500 : 400,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        title={opts?.tip ?? name ?? undefined}
      >
        {name ?? <span style={{ color: '#B8B5AC' }}>未命名</span>}
      </div>
      {id && <div style={monoStyle}>{id}</div>}
    </div>
  );
}

const STATUS_COLOR: Record<number, string> = { 1: '#0F6E56', 2: '#B27B18', 3: '#A32D2D' };

/** 状态 + 启停开关。
 * 生效状态 = 自身状态 ∧ 所属计划状态：计划暂停时组/创意开着也不会投放，
 * 显示「计划暂停」（与磁力引擎后台口径一致），开关控制的是自身状态。 */
function statusCell(row: HierRow, opts?: HierColumnOpts) {
  const campPaused = row.campaignPutStatus === 2;
  const notDelivering = campPaused && row.putStatus === 1;
  const text = (
    <span style={{ fontSize: 12, color: notDelivering ? '#B27B18' : STATUS_COLOR[row.putStatus] ?? '#888780' }}>
      {notDelivering ? '计划暂停' : row.putStatusText}
    </span>
  );
  const canToggle =
    !!opts?.onToggleStatus && (row.putStatus === 1 || row.putStatus === 2);
  if (!canToggle) return text;
  const readOnly = opts?.readOnlySet?.has(row.advertiserId) ?? false;
  const busy = opts?.statusBusy?.has(hierRowKey(row)) ?? false;
  const tip = readOnly
    ? '代投账户为只读，不能调整投放状态'
    : notDelivering
      ? '组/创意自身开启，但所属计划已暂停——当前不会投放；开关只控制自身状态，计划要在「进入账户」的计划列表里开'
      : row.putStatus === 1
        ? '点击暂停投放'
        : '点击开启投放';
  return (
    <Space size={6}>
      <Tooltip title={tip}>
        <Switch
          size="small"
          checked={row.putStatus === 1}
          disabled={readOnly || busy}
          loading={busy}
          onChange={(v) => opts?.onToggleStatus?.(row, v ? 'RUN' : 'PAUSE')}
        />
      </Tooltip>
      {text}
    </Space>
  );
}

const metricColumns = (opts: { withBudget: boolean; withBid: boolean }): ColumnsType<HierRow> => [
  {
    title: '消耗(元)',
    key: 'charge',
    dataIndex: 'charge',
    width: 96,
    align: 'right',
    sorter: (a, b) => a.charge - b.charge,
    defaultSortOrder: 'descend',
    render: (_, r) => <b>{fmtMoney(r.charge)}</b>,
  },
  {
    title: '展示数',
    key: 'show',
    dataIndex: 'show',
    width: 92,
    align: 'right',
    sorter: (a, b) => a.show - b.show,
    render: (_, r) => (r.show > 0 ? fmtInt(r.show) : '—'),
  },
  {
    title: '点击率',
    key: 'clickRatio',
    dataIndex: 'clickRatio',
    width: 84,
    align: 'right',
    sorter: (a, b) => a.clickRatio - b.clickRatio,
    render: (_, r) => fmtPct(r.clickRatio),
  },
  {
    title: '转化数',
    key: 'conversionNum',
    dataIndex: 'conversionNum',
    width: 84,
    align: 'right',
    sorter: (a, b) => a.conversionNum - b.conversionNum,
    render: (_, r) => (r.conversionNum > 0 ? fmtInt(r.conversionNum) : '—'),
  },
  {
    title: '转化率',
    key: 'conversionRatio',
    dataIndex: 'conversionRatio',
    width: 84,
    align: 'right',
    sorter: (a, b) => a.conversionRatio - b.conversionRatio,
    render: (_, r) => fmtPct(r.conversionRatio),
  },
  {
    title: '激活数',
    key: 'activation',
    dataIndex: 'activation',
    width: 80,
    align: 'right',
    sorter: (a, b) => a.activation - b.activation,
    render: (_, r) => (r.activation > 0 ? fmtInt(r.activation) : '—'),
  },
  {
    title: '激活成本(元)',
    key: 'activationCost',
    dataIndex: 'activationCost',
    width: 104,
    align: 'right',
    sorter: (a, b) => a.activationCost - b.activationCost,
    render: (_, r) => (r.activationCost > 0 ? fmtMoney(r.activationCost) : '—'),
  },
  {
    title: '注册数',
    key: 'registerCount',
    dataIndex: 'registerCount',
    width: 80,
    align: 'right',
    sorter: (a, b) => a.registerCount - b.registerCount,
    render: (_, r) => (r.registerCount > 0 ? fmtInt(r.registerCount) : '—'),
  },
  {
    title: '付费次数',
    key: 'payCount',
    dataIndex: 'payCount',
    width: 84,
    align: 'right',
    sorter: (a, b) => a.payCount - b.payCount,
    render: (_, r) => (r.payCount > 0 ? fmtInt(r.payCount) : '—'),
  },
  ...(opts.withBudget
    ? [
        {
          title: '日预算(元)',
          key: 'dayBudget',
          dataIndex: 'dayBudgetYuan',
          width: 100,
          align: 'right' as const,
          render: (_: unknown, r: HierRow) =>
            r.dayBudgetYuan === 0 ? (
              <Tooltip title="0 = 不限">
                <span style={{ fontSize: 12 }}>不限</span>
              </Tooltip>
            ) : (
              <span style={{ fontSize: 12 }}>{fmtMoney(r.dayBudgetYuan)}</span>
            ),
        },
      ]
    : []),
  ...(opts.withBid
    ? [
        {
          title: '出价(元)',
          key: 'bid',
          dataIndex: 'bidYuan',
          width: 104,
          align: 'right' as const,
          render: (_: unknown, r: HierRow) => (
            <span style={{ fontSize: 12 }}>
              {r.bidYuan > 0 ? fmtMoney(r.bidYuan) : '—'}
              {r.bidType != null && (
                <Tag style={{ fontSize: 10, lineHeight: '16px', marginInlineEnd: 0, marginLeft: 4 }}>
                  {BID_TYPE_TEXT[r.bidType] ?? r.bidType}
                </Tag>
              )}
            </span>
          ),
        },
      ]
    : []),
];

/** 计划明细：账户 / 计划 / 状态(含开关) / 指标 / 日预算 */
export function buildCampaignColumns(opts: HierColumnOpts): ColumnsType<HierRow> {
  const { onOpenAccount } = opts;
  return [
    {
      title: '广告账户',
      key: 'account',
      width: 200,
      fixed: 'left',
      render: (_, r) => accountCell(r, onOpenAccount),
    },
    {
      title: '计划',
      key: 'campaign',
      width: 300,
      render: (_, r) => nameCell(r.campaignName, r.campaignId, { bold: true, tip: r.campaignName ?? undefined }),
    },
    { title: '状态', key: 'status', dataIndex: 'putStatusText', width: 110, render: (_, r) => statusCell(r, opts) },
    ...metricColumns({ withBudget: true, withBid: false }),
    {
      title: '操作',
      key: 'ops',
      width: 92,
      fixed: 'right',
      render: (_, r) => (
        <a style={{ fontSize: 12 }} onClick={() => onOpenAccount(r.advertiserId)}>
          进入账户
        </a>
      ),
    },
  ];
}

/** 广告组明细：账户 / 计划 / 组 / 状态(含开关) / 指标 / 预算 / 出价 */
export function buildUnitColumns(opts: HierColumnOpts): ColumnsType<HierRow> {
  const { onOpenAccount } = opts;
  return [
    {
      title: '广告账户',
      key: 'account',
      width: 200,
      fixed: 'left',
      render: (_, r) => accountCell(r, onOpenAccount),
    },
    {
      title: '计划',
      key: 'campaign',
      width: 190,
      render: (_, r) => nameCell(r.campaignName, r.campaignId),
    },
    {
      title: '广告组',
      key: 'unit',
      width: 220,
      render: (_, r) => nameCell(r.unitName, r.unitId, { bold: true, tip: r.unitName ?? undefined }),
    },
    { title: '状态', key: 'status', dataIndex: 'putStatusText', width: 110, render: (_, r) => statusCell(r, opts) },
    ...metricColumns({ withBudget: true, withBid: true }),
    {
      title: '操作',
      key: 'ops',
      width: 92,
      fixed: 'right',
      render: (_, r) => (
        <a style={{ fontSize: 12 }} onClick={() => onOpenAccount(r.advertiserId)}>
          进入账户
        </a>
      ),
    },
  ];
}

/** 创意明细：账户 / 计划 / 组 / 创意 / 状态(含开关) / 指标 */
export function buildCreativeColumns(opts: HierColumnOpts): ColumnsType<HierRow> {
  const { onOpenAccount } = opts;
  return [
    {
      title: '广告账户',
      key: 'account',
      width: 190,
      fixed: 'left',
      render: (_, r) => accountCell(r, onOpenAccount),
    },
    {
      title: '计划',
      key: 'campaign',
      width: 170,
      render: (_, r) => nameCell(r.campaignName, r.campaignId),
    },
    {
      title: '广告组',
      key: 'unit',
      width: 190,
      render: (_, r) => nameCell(r.unitName, r.unitId),
    },
    {
      title: '创意',
      key: 'creative',
      width: 280,
      render: (_, r) => nameCell(r.creativeName, r.creativeId, { bold: true, tip: r.creativeName ?? undefined }),
    },
    { title: '状态', key: 'status', dataIndex: 'putStatusText', width: 110, render: (_, r) => statusCell(r, opts) },
    ...metricColumns({ withBudget: false, withBid: false }),
    {
      title: '操作',
      key: 'ops',
      width: 92,
      fixed: 'right',
      render: (_, r) => (
        <a style={{ fontSize: 12 }} onClick={() => onOpenAccount(r.advertiserId)}>
          进入账户
        </a>
      ),
    },
  ];
}
