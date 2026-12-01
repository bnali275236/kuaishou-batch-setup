import {
  DownOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Empty, Input, Segmented, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import ReactECharts from 'echarts-for-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, explainError } from '../api/client';
import type { AccountSummary } from '@wkbd/shared';
import { useBoardTable } from '../components/BoardTable';
import { quickPresets } from '../components/QuickRanges';
import { AccountDrawer } from './dashboard/AccountDrawer';
import { OptimizeButtons } from './dashboard/OptimizePanel';
import { buildCampaignColumns, buildCreativeColumns, buildUnitColumns, type HierColumnOpts } from './dashboard/hierColumns';
import { hierRowKey, hierRowMatches, useHierarchy, type DetailLevel, type HierRow } from './dashboard/useHierarchy';

interface OverviewTotals {
  charge: number;
  show: number;
  photoClick: number;
  bclick: number;
  photoClickRatio: number;
  actionRatio: number;
  impression1kCost: number;
  photoClickCost: number;
  actionCost: number;
  conversionNum: number;
  conversionRatio: number;
  activation: number;
  activationCost: number;
  registerCount: number;
  registerCost: number;
  payCount: number;
  payCost: number;
  payFirstDayCount: number;
  payFirstDayCost: number;
}

interface OverviewAccountRow {
  advertiserId: string;
  accountName: string | null;
  charge: number;
  show: number;
  /** 行为数（点击）原始计数；旧缓存可能没有，用 actionRatio×show 兜底 */
  bclick?: number;
  /** 转化数原始计数；旧缓存没有时用 conversionRatio×bclick 兜底 */
  conversionNum?: number;
  impression1kCost: number;
  photoClickRatio: number;
  actionRatio: number;
  conversionRatio: number;
  activation: number;
  activationCost: number;
  registerCount: number;
  registerCost: number;
  payCount: number;
  payCost: number;
  payFirstDayCount: number;
  payFirstDayCost: number;
  /** 本地缺失的历史天数（超出平台窗口且工作台没运行过的日期） */
  missingDays?: number;
  error?: string;
}

/** 走势行：hour 有了是小时行、date 有了是日行；label 由调用方给（HH:00 / MM-DD） */
interface TrendRow {
  hour?: number;
  /** 日行的日期（yyyy-MM-dd）；小时行无 */
  statDate?: string;
  charge: number;
  show: number;
  photoClick?: number;
  bclick: number;
  conversionNum: number;
  activation: number;
  registerCount: number;
  payCount: number;
  payFirstDayCount: number;
  photoClickCost?: number;
}

/** /api/report/trend 返回：hours = 全部账户合计；byAccount = 每账户各自的小时序列（筛选后现场聚合用） */
interface TrendResponse {
  hours: TrendRow[];
  byAccount?: Record<string, TrendRow[]>;
}

interface OverviewResult {
  totals: OverviewTotals;
  accounts: OverviewAccountRow[];
  /** 多账户按天聚合的原始计数（多天区间走势图数据源） */
  daily: Array<{
    statDate: string;
    charge: number;
    show: number;
    bclick: number;
    conversionNum: number;
    activation: number;
    registerCount: number;
    payCount: number;
    payFirstDayCount: number;
  }>;
  /** 每账户按天原始计数（key = advertiserId）—— 关键字筛选后现场聚合走势图 */
  series?: Record<
    string,
    Array<{
      statDate: string;
      charge: number;
      show: number;
      bclick: number;
      conversionNum: number;
      activation: number;
      registerCount: number;
      payCount: number;
      payFirstDayCount: number;
    }>
  >;
  fetchedAt: string;
  range: { startDate: string; endDate: string; granularity: 'DAILY' | 'HOURLY' };
}

interface ReportMeta {
  realtimeLookbackDays: number;
  /** 本地历史最早/最新日期（历史数据已永久留存，日期选择器以此为准） */
  earliestDate: string | null;
  latestDate: string | null;
  storedDays: number;
  /** 6 个月历史异步回补进度 */
  backfill?: {
    targetDays: number;
    targetStartDate: string;
    done: number;
    total: number;
    quotaUsed: number;
    quotaLimit: number;
  };
  note: string;
}

const fmtMoney = (n: number) => n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n: number) => Math.round(n).toLocaleString('zh-CN');
const fmtPct = (n: number) => `${(n * 100).toFixed(2)}%`;

const EMPTY_TOTALS: OverviewTotals = {
  charge: 0,
  show: 0,
  photoClick: 0,
  bclick: 0,
  photoClickRatio: 0,
  actionRatio: 0,
  impression1kCost: 0,
  photoClickCost: 0,
  actionCost: 0,
  conversionNum: 0,
  conversionRatio: 0,
  activation: 0,
  activationCost: 0,
  registerCount: 0,
  registerCost: 0,
  payCount: 0,
  payCost: 0,
  payFirstDayCount: 0,
  payFirstDayCost: 0,
};

/**
 * 按「当前筛出来的账户行」重算页面顶部汇总。
 * 口径与后端 deriveSummary 一致：计数直接相加，比率/成本一律用原始计数重算
 * （绝不对各账户的比率做算术平均，否则小账户会把大盘拉偏）。
 */
function sumTotals(rows: OverviewAccountRow[]): OverviewTotals {
  let charge = 0;
  let show = 0;
  let bclick = 0;
  let conversionNum = 0;
  let activation = 0;
  let registerCount = 0;
  let payCount = 0;
  let payFirstDayCount = 0;
  for (const r of rows) {
    charge += r.charge;
    show += r.show;
    const b = typeof r.bclick === 'number' ? r.bclick : r.actionRatio * r.show;
    const c = typeof r.conversionNum === 'number' ? r.conversionNum : r.conversionRatio * b;
    bclick += b;
    conversionNum += c;
    activation += r.activation;
    registerCount += r.registerCount;
    payCount += r.payCount;
    payFirstDayCount += r.payFirstDayCount;
  }
  const div = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) / 100 : 0);
  return {
    ...EMPTY_TOTALS,
    charge,
    show,
    bclick,
    conversionNum,
    actionRatio: show > 0 ? bclick / show : 0,
    impression1kCost: show > 0 ? Math.round((charge / show) * 1000 * 100) / 100 : 0,
    conversionRatio: bclick > 0 ? conversionNum / bclick : 0,
    activation,
    activationCost: div(charge, activation),
    registerCount,
    registerCost: div(charge, registerCount),
    payCount,
    payCost: div(charge, payCount),
    payFirstDayCount,
    payFirstDayCost: div(charge, payFirstDayCount),
  };
}

/**
 * 把多份走势行按小时/日期合并成一条曲线（原始计数相加，比率/成本由指标函数现算）。
 * 用于关键字筛选后：只把筛选中账户的每账户序列喂进来，走势即随筛选实时变化。
 * groups 里允许出现 undefined（账户在序列里没有数据行），直接跳过。
 */
function aggregateTrend(groups: Array<TrendRow[] | undefined | null>): TrendRow[] {
  type Acc2 = Required<Pick<TrendRow, 'charge' | 'show' | 'bclick' | 'conversionNum' | 'activation' | 'registerCount' | 'payCount' | 'payFirstDayCount'>> & {
    hour?: number;
    statDate?: string;
  };
  const blank = (): Omit<Acc2, 'hour' | 'statDate'> => ({
    charge: 0,
    show: 0,
    bclick: 0,
    conversionNum: 0,
    activation: 0,
    registerCount: 0,
    payCount: 0,
    payFirstDayCount: 0,
  });
  const map = new Map<string, Acc2>();
  for (const rows of groups) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      const key = r.hour !== undefined ? `h${r.hour}` : `d${r.statDate}`;
      const b = map.get(key) ?? {
        ...(r.hour !== undefined ? { hour: r.hour } : { statDate: r.statDate ?? '' }),
        ...blank(),
      };
      b.charge += r.charge;
      b.show += r.show;
      b.bclick += r.bclick;
      b.conversionNum += r.conversionNum;
      b.activation += r.activation;
      b.registerCount += r.registerCount;
      b.payCount += r.payCount;
      b.payFirstDayCount += r.payFirstDayCount;
      map.set(key, b);
    }
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return [...map.values()]
    .sort((a, b) =>
      a.hour !== undefined && b.hour !== undefined
        ? a.hour - b.hour
        : (a.statDate ?? '').localeCompare(b.statDate ?? ''),
    )
    .map((b) => ({
      ...(b.hour !== undefined ? { hour: b.hour } : { statDate: b.statDate }),
      charge: r2(b.charge),
      show: b.show,
      bclick: b.bclick,
      conversionNum: b.conversionNum,
      activation: b.activation,
      registerCount: b.registerCount,
      payCount: b.payCount,
      payFirstDayCount: b.payFirstDayCount,
    }));
}

/* ------------------------------------------------------------------
 * 分时趋势可选指标（与上方核心指标同一套口径）
 * 官方字段字典核实（2026-09，广告主数据文档）：
 *   show        = 封面曝光数
 *   aclick      = 素材曝光数（恒等于播放数）
 *   photo_click = 封面点击数
 *   bclick      = 行为数（快手把「点击」称为行为数）
 *   action_ratio(行为率) = bclick / aclick
 *   impression_1k_cost   = 平均千次【封面】曝光花费
 * 本工作台的「展示数 / 千展 / 点击率」统一走**素材曝光数 aclick** 口径：
 * 展示数=aclick、千展=消耗÷aclick×1000、点击率=bclick÷aclick，
 * 三列可互相验算，也与素材看板保持一致。
 * ------------------------------------------------------------------ */
type TrendMetricKey =
  | 'charge'
  | 'impression1kCost'
  | 'actionRatio'
  | 'conversionRatio'
  | 'activation'
  | 'activationCost'
  | 'registerCount'
  | 'registerCost'
  | 'payCount'
  | 'payCost'
  | 'payFirstDayCount'
  | 'payFirstDayCost';

const TREND_METRICS: Array<{ key: TrendMetricKey; label: string; value: (r: TrendRow) => number }> = [
  { key: 'charge', label: '消耗(元)', value: (r) => r.charge },
  { key: 'impression1kCost', label: '千展(元)', value: (r) => (r.show > 0 ? r.charge / r.show * 1000 : 0) },
  { key: 'actionRatio', label: '点击率', value: (r) => (r.show > 0 ? r.bclick / r.show : 0) },
  { key: 'conversionRatio', label: '转化率', value: (r) => (r.bclick > 0 ? r.conversionNum / r.bclick : 0) },
  { key: 'activation', label: '激活数', value: (r) => r.activation },
  { key: 'activationCost', label: '激活成本(元)', value: (r) => (r.activation > 0 ? r.charge / r.activation : 0) },
  { key: 'registerCount', label: '注册数', value: (r) => r.registerCount },
  { key: 'registerCost', label: '注册成本(元)', value: (r) => (r.registerCount > 0 ? r.charge / r.registerCount : 0) },
  { key: 'payCount', label: '付费次数', value: (r) => r.payCount },
  { key: 'payCost', label: '付费成本(元)', value: (r) => (r.payCount > 0 ? r.charge / r.payCount : 0) },
  { key: 'payFirstDayCount', label: '首日付费次数', value: (r) => r.payFirstDayCount },
  { key: 'payFirstDayCost', label: '首日付费成本(元)', value: (r) => (r.payFirstDayCount > 0 ? r.charge / r.payFirstDayCount : 0) },
];
const trendMetricOf = (key: TrendMetricKey) => TREND_METRICS.find((m) => m.key === key) ?? TREND_METRICS[0];

/* ------------------------------------------------------------------
 * 本地缓存：切走再切回、切历史日期都直接展示上次数据；
 * 「拉取数据」按钮才强制重新请求，新参数没有缓存时自动拉一次
 * ------------------------------------------------------------------ */
const CACHE_KEY = 'wkbd_dash_cache_v2';
/** 自动刷新偏好（长期开关：点一次记住，切页/重开都保持） */
const AUTO_REFRESH_KEY = 'wkbd_dash_auto_refresh';

function readAutoRefresh(): boolean {
  try {
    return localStorage.getItem(AUTO_REFRESH_KEY) === '1';
  } catch {
    return false;
  }
}

function writeAutoRefresh(on: boolean): void {
  try {
    localStorage.setItem(AUTO_REFRESH_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** 账户明细的展示层级（账户 / 广告组 / 创意），同样按浏览器记住 */
const DETAIL_LEVEL_KEY = 'wkbd_dash_detail_level';

function readDetailLevel(): DetailLevel {
  try {
    const v = localStorage.getItem(DETAIL_LEVEL_KEY);
    return v === 'unit' || v === 'creative' ? v : 'account';
  } catch {
    return 'account';
  }
}

function writeDetailLevel(v: DetailLevel): void {
  try {
    localStorage.setItem(DETAIL_LEVEL_KEY, v);
  } catch {
    /* ignore */
  }
}

interface CacheEntry {
  result: OverviewResult;
  /** 单日小时走势（hours = 合计；byAccount = 每账户明细，筛选后现场聚合） */
  trend: TrendResponse | null;
  savedAt: string;
}

type CacheMap = Record<string, CacheEntry>;

/** 拉取全失败的整份结果（例如凭证刚失效时每行都带 error）：这种「零数据」不能当缓存留着，
 * 否则授权恢复后页面还在展示一份看起来正常的 0.00 报表。 */
function isFailedResult(result: OverviewResult | null | undefined): boolean {
  const rows = result?.accounts ?? [];
  return rows.length > 0 && rows.every((a) => !!a.error);
}

function readCache(): CacheMap {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as CacheMap) : {};
  } catch {
    return {};
  }
}

/** 取一份可用缓存：全失败的缓存视为没有（触发重新拉取） */
function readCacheEntry(key: string): CacheEntry | undefined {
  const hit = readCache()[key];
  return hit && !isFailedResult(hit.result) ? hit : undefined;
}

function writeCache(key: string, entry: CacheEntry): void {
  if (isFailedResult(entry.result)) return; // 全失败的「零数据」不入缓存
  try {
    const map = readCache();
    map[key] = entry;
    // 只保留最近 40 份，防止无限膨胀（每份含每账户序列，比旧版大）
    const keys = Object.keys(map);
    if (keys.length > 40) {
      for (const k of keys.slice(0, keys.length - 40)) delete map[k];
    }
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(map));
    } catch {
      // 配额超限：淘汰最旧一半再试一次；仍失败则放弃缓存（不影响页面数据）
      const ks = Object.keys(map);
      for (const k of ks.slice(0, Math.ceil(ks.length / 2))) delete map[k];
      localStorage.setItem(CACHE_KEY, JSON.stringify(map));
    }
  } catch {
    /* ignore */
  }
}

export default function DashboardPage() {
  const { modal, message } = App.useApp();

  const { data: meta, reload: metaReload } = useQuerySilent<ReportMeta>('/api/report/meta');
  const { data: accounts } = useQuerySilent<AccountSummary[]>('/api/oauth/accounts');

  // 账户本身启用、且所属授权凭证未失效，才算可用
  const usable = useMemo(
    () =>
      (accounts ?? []).filter(
        (a) => a.status === 'ACTIVE' && (a.grantStatus === 'ACTIVE' || a.grantStatus === 'REFRESHING'),
      ),
    [accounts],
  );

  /** 代投白名单（只读）账户集合：下钻抽屉与组/创意表里隐藏全部调整操作 */
  const readOnlySet = useMemo(
    () => new Set((accounts ?? []).filter((a) => a.readOnly).map((a) => a.advertiserId)),
    [accounts],
  );

  const [selected, setSelected] = useState<string[]>([]);
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [dayjs(), dayjs()]);
  /** 自动刷新：持久化在本地，切标签 / 刷新页面 / 重开浏览器都保持上次的选择 */
  const [autoRefresh, setAutoRefresh] = useState<boolean>(readAutoRefresh);

  const [result, setResult] = useState<OverviewResult | null>(null);
  const [trend, setTrend] = useState<TrendResponse | null>(null);
  const [loading, setLoading] = useState(false);
  /** 下钻抽屉：非空 = 正在查看该账户的 计划/组/创意 层级 */
  const [drill, setDrill] = useState<string | null>(null);
  /** 账户明细关键字：空 = 全部；否则按「账户名 / 账户 ID」模糊匹配，汇总随之重算 */
  const [keyword, setKeyword] = useState('');
  /** 分时走势是否收起（大屏盯盘时可让明细表上移） */
  const [chartCollapsed, setChartCollapsed] = useState(false);
  /** 明细表展示层级：账户（默认）/ 广告组 / 创意 —— 后两者直接平铺所有账户的组、创意 */
  const [detailLevel, setDetailLevel] = useState<DetailLevel>(readDetailLevel);
  /** 账户表勾选：纯筛选标记，不影响数据拉取范围；决定组/创意视图看哪些账户的下级（层层嵌套） */
  const [selAccounts, setSelAccounts] = useState<string[]>([]);
  /** 计划勾选（key = advertiserId-campaignId）：批量启停用；且组/创意视图按它层层过滤 */
  const [selCampaigns, setSelCampaigns] = useState<string[]>([]);
  /** 广告组勾选（key = advertiserId-unitId）：批量启停用；且创意视图按它层层过滤 */
  const [selUnits, setSelUnits] = useState<string[]>([]);
  /** 创意勾选（key = advertiserId-creativeId）：仅批量启停用 */
  const [selCreatives, setSelCreatives] = useState<string[]>([]);
  /** 正在启停中的行 key：开关转圈 + 批量按钮 loading */
  const [statusBusy, setStatusBusy] = useState<Set<string>>(new Set());

  // 默认全选可用账户
  const effectiveSelection = selected.length > 0 ? selected : usable.map((a) => a.advertiserId);
  const startDate = range[0].format('YYYY-MM-DD');
  const endDate = range[1].format('YYYY-MM-DD');
  const isSingleDay = startDate === endDate;
  // 历史数据已本地永久留存：日期下限看本地库（没积累过就不限），上限只拦未来
  const histMinDate = meta?.earliestDate ? dayjs(meta.earliestDate) : null;

  const paramKey = `${effectiveSelection.join(',')}|${startDate}|${endDate}`;
  const paramKeyRef = useRef(paramKey);
  paramKeyRef.current = paramKey;

  const fetchData = useCallback(
    async (key: string) => {
      // 解析参数（账户集合 | 开始 | 结束）；粒度固定按天——小时曲线由 /api/report/trend 单独提供
      const [ids, start, end] = [
        key.split('|')[0] ? key.split('|')[0].split(',').filter(Boolean) : [],
        key.split('|')[1],
        key.split('|')[2],
      ];
      if (ids.length === 0) return;
      setLoading(true);
      try {
        const overview = await api.post<OverviewResult>('/api/report/overview', {
          advertiserIds: ids,
          startDate: start,
          endDate: end,
          granularity: 'DAILY',
        });
        let trendRows: TrendResponse | null = null;
        if (start === end) {
          // 单日：小时走势实时查；多天区间不再请求小时数据 —— 走势图直接用 overview.daily（按天横坐标）
          trendRows = await api
            .post<TrendResponse>('/api/report/trend', { advertiserIds: ids, date: start })
            .catch(() => null);
        }
        if (paramKeyRef.current !== key) return; // 参数已变，丢弃过期响应
        setResult(overview);
        setTrend(trendRows);
        writeCache(key, {
          result: overview,
          trend: trendRows,
          savedAt: new Date().toISOString(),
        });
      } catch (err) {
        modal.error({ title: '数据拉取失败', content: explainError(err) });
      } finally {
        if (paramKeyRef.current === key) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // 参数变化：有缓存直接展示；没有缓存自动拉一次（切换历史日期无需手动同步）
  useEffect(() => {
    const cache = readCacheEntry(paramKey);
    if (cache) {
      setResult(cache.result);
      setTrend(cache.trend);
      return;
    }
    setResult(null);
    setTrend(null);
    if (usable.length > 0) void fetchData(paramKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramKey, usable.length]);

  // 自动刷新：每 5 分钟重拉一次并写缓存
  useEffect(() => {
    if (!autoRefresh) return;
    // 切回本页时缓存可能已过期（组件卸载期间定时器不跑）：超过 5 分钟就立刻补拉一次，
    // 不然要傻等满一个周期才有新数。（无缓存的情况由上面 paramKey 的 effect 负责首拉）
    const cached = readCacheEntry(paramKeyRef.current);
    if (cached && Date.now() - new Date(cached.savedAt).getTime() > 5 * 60_000) {
      void fetchData(paramKeyRef.current);
    }
    const timer = setInterval(() => void fetchData(paramKeyRef.current), 5 * 60_000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchData]);

  /* ---------------- 图表 ---------------- */

  const [barMetric, setBarMetric] = useState<TrendMetricKey>('charge');
  const [lineMetric, setLineMetric] = useState<TrendMetricKey>('payCount');

  /* —— 关键字筛选：影响「明细表 + 顶部汇总 + 走势图」，全部同源重算 —— */
  const keywordTrim = keyword.trim().toLowerCase();
  const filteredAccounts = useMemo(() => {
    const rows = result?.accounts ?? [];
    if (!keywordTrim) return rows;
    return rows.filter(
      (a) => (a.accountName ?? '').toLowerCase().includes(keywordTrim) || a.advertiserId.includes(keywordTrim),
    );
  }, [result, keywordTrim]);

  /** 一键优化的扫描范围：账户勾选优先（看板上的多选），未勾则用当前筛选后的全部账户 */
  const optimizeScope = useMemo(() => {
    const rows = selAccounts.length
      ? filteredAccounts.filter((a) => selAccounts.includes(a.advertiserId))
      : filteredAccounts;
    return rows.map((a) => a.advertiserId);
  }, [filteredAccounts, selAccounts]);

  /* —— 组 / 创意层级明细 ——
   * 平台只提供单账户的组/创意接口，这里按账户扇出后平铺成一张表；
   * 结构 5 分钟进程内复用（切组↔创意不重复拉），结果按「层级+账户集+日期」落本地缓存。
   * 账户表的勾选（selAccounts）不改变数据拉取范围，只筛「看哪些账户的组/创意」——层层嵌套。 */
  const hierAccountsAll = useMemo(
    () =>
      (result?.accounts ?? []).map((a) => ({
        advertiserId: a.advertiserId,
        accountName: a.accountName ?? null,
      })),
    [result],
  );
  const selAccountSet = useMemo(() => new Set(selAccounts), [selAccounts]);
  const hierAccounts = useMemo(
    () => (selAccountSet.size > 0 ? hierAccountsAll.filter((a) => selAccountSet.has(a.advertiserId)) : hierAccountsAll),
    [hierAccountsAll, selAccountSet],
  );
  const hierToday = dayjs().format('YYYY-MM-DD');
  const hierMinDate = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
  const hierStart = startDate < hierMinDate ? hierMinDate : startDate;
  const hierEnd = endDate > hierToday ? hierToday : endDate;
  const hierRangeClamped = hierStart !== startDate || hierEnd !== endDate;
  const hier = useHierarchy({
    level: detailLevel,
    accounts: hierAccounts,
    startDate: hierStart,
    endDate: hierEnd,
  });
  /** 广告组视图数据：仅按关键字过滤 */
  /** 计划视图数据：仅关键字过滤 */
  const campaignRows = useMemo(
    () => (keywordTrim ? hier.rows.filter((r) => hierRowMatches(r, keywordTrim)) : hier.rows),
    [hier.rows, keywordTrim],
  );
  /** 广告组视图数据：关键字 + 按「选中的计划」过滤（层层嵌套） */
  const selCampaignSet = useMemo(() => new Set(selCampaigns), [selCampaigns]);
  const unitRows = useMemo(() => {
    let rows = hier.rows;
    if (selCampaignSet.size > 0) {
      rows = rows.filter((r) => r.campaignId != null && selCampaignSet.has(`${r.advertiserId}-${r.campaignId}`));
    }
    if (keywordTrim) rows = rows.filter((r) => hierRowMatches(r, keywordTrim));
    return rows;
  }, [hier.rows, selCampaignSet, keywordTrim]);
  /** 创意视图数据：关键字 + 选中的计划 + 选中的广告组（层层嵌套，逐层收窄） */
  const selUnitSet = useMemo(() => new Set(selUnits), [selUnits]);
  const creativeRows = useMemo(() => {
    let rows = hier.rows;
    if (selCampaignSet.size > 0) {
      rows = rows.filter((r) => r.campaignId != null && selCampaignSet.has(`${r.advertiserId}-${r.campaignId}`));
    }
    if (selUnitSet.size > 0) {
      rows = rows.filter((r) => r.unitId != null && selUnitSet.has(`${r.advertiserId}-${r.unitId}`));
    }
    if (keywordTrim) rows = rows.filter((r) => hierRowMatches(r, keywordTrim));
    return rows;
  }, [hier.rows, selCampaignSet, selUnitSet, keywordTrim]);
  /** 勾选行对应的实际数据（批量启停的目标；关键字过滤后勾选仍在，但不匹配的行不参与操作） */
  const selCreativeSet = useMemo(() => new Set(selCreatives), [selCreatives]);
  const selCampaignRows = useMemo(
    () => campaignRows.filter((r) => selCampaignSet.has(hierRowKey(r))),
    [campaignRows, selCampaignSet],
  );
  const selUnitRows = useMemo(() => unitRows.filter((r) => selUnitSet.has(hierRowKey(r))), [unitRows, selUnitSet]);
  const selCreativeRows = useMemo(
    () => creativeRows.filter((r) => selCreativeSet.has(hierRowKey(r))),
    [creativeRows, selCreativeSet],
  );
  /** 层级表里一条都没返回的账户：全自动投放（UAX）账户平台不下发组/创意列表，只能看账户级数据 */
  const hierEmptyAccounts = useMemo(() => {
    if (hier.loading || hier.rows.length === 0) return [];
    const has = new Set(hier.rows.map((r) => r.advertiserId));
    return hierAccounts.filter((a) => !has.has(a.advertiserId));
  }, [hier.loading, hier.rows, hierAccounts]);

  /** 组/创意启停（单行开关与批量勾选共用）：按账户分组调 /api/manage/status，成功后本地回写 */
  const setHierStatus = useCallback(
    async (targets: HierRow[], action: 'RUN' | 'PAUSE') => {
      const level: 'campaign' | 'unit' | 'creative' =
        detailLevel === 'campaign' ? 'campaign' : detailLevel === 'unit' ? 'unit' : 'creative';
      const byAcct = new Map<string, string[]>();
      const keys = new Set<string>();
      for (const r of targets) {
        const id = level === 'campaign' ? r.campaignId : level === 'unit' ? r.unitId : r.creativeId;
        if (!id || r.putStatus !== 1 && r.putStatus !== 2) continue; // 删除/未知状态的兜底行不可操作
        if (readOnlySet.has(r.advertiserId)) continue;
        keys.add(hierRowKey(r));
        const arr = byAcct.get(r.advertiserId);
        if (arr) arr.push(id);
        else byAcct.set(r.advertiserId, [id]);
      }
      if (keys.size === 0) {
        message.warning('所选条目没有可调整投放状态的（只读账户 / 已删除 / 结构未返回）');
        return;
      }
      setStatusBusy((prev) => new Set([...prev, ...keys]));
      const fails: string[] = [];
      for (const [advertiserId, ids] of byAcct) {
        try {
          const r = await api.post<{ succeeded: string[]; errors: unknown[] }>('/api/manage/status', {
            advertiserId,
            level,
            ids,
            action,
          });
          if (r.errors?.length > 0) fails.push(`${advertiserId}：${JSON.stringify(r.errors).slice(0, 200)}`);
        } catch (err) {
          fails.push(`${advertiserId}：${explainError(err)}`);
        }
      }
      if (fails.length === 0) {
        message.success(`${action === 'RUN' ? '已开启投放' : '已暂停'} ${keys.size} 项`);
      } else {
        modal.warning({ title: '平台返回部分失败', content: fails.join('\n').slice(0, 600) });
      }
      // 无论部分失败与否，先按预期回写本地；失败条目下次刷新结构会纠正
      hier.patchStatus(keys, action === 'RUN' ? 1 : 2);
      setStatusBusy((prev) => {
        const next = new Set(prev);
        for (const k of keys) next.delete(k);
        return next;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detailLevel, readOnlySet],
  );

  /**
   * 图表数据源：单日 = 小时行（HH:00 横坐标）；多天 = overview.daily（MM-DD 横坐标），始终有图。
   * 有关键字筛选时：改用「筛选后账户」各自的序列现场聚合（与顶部汇总同源），走势随筛选实时变化。
   */
  const chartRows = useMemo<TrendRow[]>(() => {
    const useFiltered = !!keywordTrim;
    if (isSingleDay) {
      const t = trend;
      if (!t) return [];
      if (!useFiltered || !t.byAccount) return t.hours;
      return aggregateTrend(filteredAccounts.map((a) => t.byAccount?.[a.advertiserId]));
    }
    const daily = result?.daily ?? [];
    if (!useFiltered || !result?.series) {
      return daily.map((d) => ({
        statDate: d.statDate,
        charge: d.charge,
        show: d.show,
        bclick: d.bclick,
        conversionNum: d.conversionNum,
        activation: d.activation,
        registerCount: d.registerCount,
        payCount: d.payCount,
        payFirstDayCount: d.payFirstDayCount,
      }));
    }
    return aggregateTrend(filteredAccounts.map((a) => result.series?.[a.advertiserId]));
  }, [isSingleDay, trend, result, keywordTrim, filteredAccounts]);

  const chartLabels = useMemo(
    () =>
      chartRows.map((r) =>
        r.hour !== undefined ? `${String(r.hour).padStart(2, '0')}:00` : dayjs(r.statDate).format('MM-DD'),
      ),
    [chartRows],
  );

  const trendOption = useMemo(() => {
    if (chartRows.length === 0) return null;
    const bar = trendMetricOf(barMetric);
    const line = trendMetricOf(lineMetric);
    return {
      grid: { left: 56, right: 56, top: 32, bottom: 28 },
      tooltip: { trigger: 'axis' },
      legend: { data: [bar.label, line.label], top: 0, textStyle: { fontSize: 12 } },
      xAxis: {
        type: 'category',
        data: chartLabels,
        axisLabel: { fontSize: 11, color: '#888780' },
        axisLine: { lineStyle: { color: 'rgba(0,0,0,.12)' } },
      },
      yAxis: [
        {
          type: 'value',
          name: bar.label,
          nameTextStyle: { fontSize: 11, color: '#888780' },
          axisLabel: { fontSize: 11, color: '#888780' },
          splitLine: { lineStyle: { color: 'rgba(0,0,0,.06)' } },
        },
        {
          type: 'value',
          name: line.label,
          nameTextStyle: { fontSize: 11, color: '#888780' },
          axisLabel: { fontSize: 11, color: '#888780' },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: bar.label,
          type: 'bar',
          data: chartRows.map(bar.value),
          itemStyle: { color: '#7F77DD', borderRadius: [3, 3, 0, 0] },
          barMaxWidth: 18,
        },
        {
          name: line.label,
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          data: chartRows.map(line.value),
          itemStyle: { color: '#1D9E75' },
          lineStyle: { width: 2 },
          symbolSize: 5,
        },
      ],
    };
  }, [chartRows, chartLabels, barMetric, lineMetric]);

  const columns: ColumnsType<OverviewAccountRow> = [
    {
      title: '广告账户',
      dataIndex: 'advertiserId',
      render: (v: string, row) => (
        <div>
          <div
            style={{ fontSize: 13, cursor: 'pointer', color: '#534AB7', fontWeight: 500 }}
            title="点击查看该账户的计划/广告组/创意并调整"
            onClick={() => setDrill(row.advertiserId)}
          >
            {row.accountName ?? '未命名账户'}
          </div>
          <div style={{ fontSize: 11, color: '#888780', fontFamily: 'ui-monospace, Consolas, monospace' }}>
            {v}
          </div>
        </div>
      ),
    },
    {
      title: '消耗(元)',
      dataIndex: 'charge',
      align: 'right',
      sorter: (a, b) => a.charge - b.charge,
      defaultSortOrder: 'descend',
      render: (v: number) => fmtMoney(v),
    },
    {
      title: (
        <span>
          千展(元){' '}
          <Tooltip title="消耗 ÷ 展示数 × 1000。展示数取素材曝光数（aclick），与点击率同一分母">
            <QuestionCircleOutlined style={{ fontSize: 11, color: '#B8B5AC', cursor: 'help' }} />
          </Tooltip>
        </span>
      ),
      dataIndex: 'impression1kCost',
      align: 'right',
      sorter: (a, b) => a.impression1kCost - b.impression1kCost,
      render: (v: number) => (v > 0 ? fmtMoney(v) : '—'),
    },
    {
      title: (
        <span>
          点击率{' '}
          <Tooltip title="行为数 ÷ 展示数（素材曝光数 aclick）。快手把「点击」称为行为数；封面点击率是另一个指标（封面点击 ÷ 封面曝光）">
            <QuestionCircleOutlined style={{ fontSize: 11, color: '#B8B5AC', cursor: 'help' }} />
          </Tooltip>
        </span>
      ),
      dataIndex: 'actionRatio',
      align: 'right',
      sorter: (a, b) => a.actionRatio - b.actionRatio,
      render: (v: number) => (v > 0 ? fmtPct(v) : '—'),
    },
    {
      title: '转化率',
      dataIndex: 'conversionRatio',
      align: 'right',
      sorter: (a, b) => a.conversionRatio - b.conversionRatio,
      render: (v: number) => (v > 0 ? fmtPct(v) : '—'),
    },
    {
      title: '激活数',
      dataIndex: 'activation',
      align: 'right',
      sorter: (a, b) => a.activation - b.activation,
      render: (v: number) => (v > 0 ? fmtInt(v) : '—'),
    },
    {
      title: '激活成本(元)',
      dataIndex: 'activationCost',
      align: 'right',
      sorter: (a, b) => a.activationCost - b.activationCost,
      render: (v: number) => (v > 0 ? fmtMoney(v) : '—'),
    },
    {
      title: '注册数',
      dataIndex: 'registerCount',
      align: 'right',
      sorter: (a, b) => a.registerCount - b.registerCount,
      render: (v: number) => (v > 0 ? fmtInt(v) : '—'),
    },
    {
      title: '注册成本(元)',
      dataIndex: 'registerCost',
      align: 'right',
      sorter: (a, b) => a.registerCost - b.registerCost,
      render: (v: number) => (v > 0 ? fmtMoney(v) : '—'),
    },
    {
      title: '付费次数',
      dataIndex: 'payCount',
      align: 'right',
      sorter: (a, b) => a.payCount - b.payCount,
      render: (v: number) => (v > 0 ? fmtInt(v) : '—'),
    },
    {
      title: '付费成本(元)',
      dataIndex: 'payCost',
      align: 'right',
      sorter: (a, b) => a.payCost - b.payCost,
      render: (v: number) => (v > 0 ? fmtMoney(v) : '—'),
    },
    {
      title: '首日付费次数',
      dataIndex: 'payFirstDayCount',
      align: 'right',
      sorter: (a, b) => a.payFirstDayCount - b.payFirstDayCount,
      render: (v: number) => (v > 0 ? fmtInt(v) : '—'),
    },
    {
      title: '首日付费成本(元)',
      dataIndex: 'payFirstDayCost',
      align: 'right',
      sorter: (a, b) => a.payFirstDayCost - b.payFirstDayCost,
      render: (v: number) => (v > 0 ? fmtMoney(v) : '—'),
    },
    {
      title: '状态',
      key: 'state',
      width: 110,
      render: (_, row) =>
        row.error ? (
          <Tooltip title={row.error}>
            <span style={{ color: '#A32D2D', fontSize: 12 }}>拉取失败</span>
          </Tooltip>
        ) : row.missingDays && row.missingDays > 0 ? (
          <Tooltip title={`本地缺少 ${row.missingDays} 天历史数据（超出平台 7 天窗口且工作台当时未运行），该账户合计偏小`}>
            <span style={{ color: '#B27B18', fontSize: 12 }}>缺 {row.missingDays} 天</span>
          </Tooltip>
        ) : (
          <span style={{ color: '#0F6E56', fontSize: 12 }}>正常</span>
        ),
    },
    {
      title: '操作',
      key: 'ops',
      width: 90,
      render: (_, row) => (
        <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} onClick={() => setDrill(row.advertiserId)}>
          进入账户
        </Button>
      ),
    },
  ];

  /* —— 看板工具条：导出 xlsx / 重置列宽 / 自定义列（列宽可拖拽） —— */
  const board = useBoardTable<OverviewAccountRow>({
    storageKey: 'dashboard-accounts',
    columns,
    exportFileName: `盯盘看板_${startDate}_${endDate}`,
    exportRows: () => (result?.accounts ?? []) as unknown as Array<Record<string, unknown>>,
    exportValueOf: {
      advertiserId: (row) => {
        const r = row as unknown as OverviewAccountRow;
        return r.accountName ? `${r.accountName}（${r.advertiserId}）` : r.advertiserId;
      },
    },
  });

  /* 组 / 创意明细表各自一套列配置（列宽、显隐、导出都独立持久化） */
  const hierColumnOpts = useMemo<HierColumnOpts>(
    () => ({
      onOpenAccount: setDrill,
      onToggleStatus: (row, action) => void setHierStatus([row], action),
      statusBusy,
      readOnlySet,
    }),
    [statusBusy, readOnlySet],
  );
  const campaignColumns = useMemo(() => buildCampaignColumns(hierColumnOpts), [hierColumnOpts]);
  const unitColumns = useMemo(() => buildUnitColumns(hierColumnOpts), [hierColumnOpts]);
  const creativeColumns = useMemo(() => buildCreativeColumns(hierColumnOpts), [hierColumnOpts]);
  const campaignBoard = useBoardTable<HierRow>({
    storageKey: 'dashboard-campaigns',
    columns: campaignColumns,
    exportFileName: `计划明细_${hierStart}_${hierEnd}`,
    exportRows: () => campaignRows as unknown as Array<Record<string, unknown>>,
    exportValueOf: {
      account: (row) => {
        const r = row as unknown as HierRow;
        return r.accountName ? `${r.accountName}（${r.advertiserId}）` : r.advertiserId;
      },
      campaign: (row) => {
        const r = row as unknown as HierRow;
        return r.campaignName ?? r.campaignId ?? '';
      },
    },
  });
  const unitBoard = useBoardTable<HierRow>({
    storageKey: 'dashboard-units',
    columns: unitColumns,
    exportFileName: `广告组明细_${hierStart}_${hierEnd}`,
    exportRows: () => unitRows as unknown as Array<Record<string, unknown>>,
    exportValueOf: {
      account: (row) => {
        const r = row as unknown as HierRow;
        return r.accountName ? `${r.accountName}（${r.advertiserId}）` : r.advertiserId;
      },
      campaign: (row) => {
        const r = row as unknown as HierRow;
        return r.campaignName ?? r.campaignId ?? '';
      },
      unit: (row) => {
        const r = row as unknown as HierRow;
        return r.unitName ?? r.unitId ?? '';
      },
    },
  });
  const creativeBoard = useBoardTable<HierRow>({
    storageKey: 'dashboard-creatives',
    columns: creativeColumns,
    exportFileName: `创意明细_${hierStart}_${hierEnd}`,
    exportRows: () => creativeRows as unknown as Array<Record<string, unknown>>,
    exportValueOf: {
      account: (row) => {
        const r = row as unknown as HierRow;
        return r.accountName ? `${r.accountName}（${r.advertiserId}）` : r.advertiserId;
      },
      campaign: (row) => {
        const r = row as unknown as HierRow;
        return r.campaignName ?? r.campaignId ?? '';
      },
      unit: (row) => {
        const r = row as unknown as HierRow;
        return r.unitName ?? r.unitId ?? '';
      },
      creative: (row) => {
        const r = row as unknown as HierRow;
        return r.creativeName ?? r.creativeId ?? '';
      },
    },
  });

  /* 计划/组/创意表勾选列（一键全选 / 单选），配合表上方批量启停工具条 */
  const campaignRowSelection = {
    selectedRowKeys: selCampaigns,
    onChange: (keys: React.Key[]) => setSelCampaigns(keys.map(String)),
    getCheckboxProps: (r: HierRow) => ({ disabled: !r.campaignId }),
    preserveSelectedRowKeys: true,
    columnWidth: 36,
    fixed: true as const,
  };
  const unitRowSelection = {
    selectedRowKeys: selUnits,
    onChange: (keys: React.Key[]) => setSelUnits(keys.map(String)),
    getCheckboxProps: (r: HierRow) => ({ disabled: !r.unitId }),
    preserveSelectedRowKeys: true,
    columnWidth: 36,
    fixed: true as const,
  };
  const creativeRowSelection = {
    selectedRowKeys: selCreatives,
    onChange: (keys: React.Key[]) => setSelCreatives(keys.map(String)),
    getCheckboxProps: (r: HierRow) => ({ disabled: !r.creativeId }),
    preserveSelectedRowKeys: true,
    columnWidth: 36,
    fixed: true as const,
  };

  /* 层级视图聚合：计划/组/创意共用一套渲染，避免到处都是三元 */
  const levelLabel = detailLevel === 'campaign' ? '计划' : detailLevel === 'unit' ? '广告组' : '创意';
  const hierView = {
    board: detailLevel === 'campaign' ? campaignBoard : detailLevel === 'unit' ? unitBoard : creativeBoard,
    rows: detailLevel === 'campaign' ? campaignRows : detailLevel === 'unit' ? unitRows : creativeRows,
    rowSelection:
      detailLevel === 'campaign' ? campaignRowSelection : detailLevel === 'unit' ? unitRowSelection : creativeRowSelection,
    scrollX: detailLevel === 'campaign' ? 1640 : detailLevel === 'unit' ? 1800 : 1680,
    selCount: detailLevel === 'campaign' ? selCampaigns.length : detailLevel === 'unit' ? selUnits.length : selCreatives.length,
    selRows: detailLevel === 'campaign' ? selCampaignRows : detailLevel === 'unit' ? selUnitRows : selCreativeRows,
    clearSel: () =>
      detailLevel === 'campaign' ? setSelCampaigns([]) : detailLevel === 'unit' ? setSelUnits([]) : setSelCreatives([]),
  };

  /** 账户表勾选列：纯筛选（selAccounts，空=全部），勾选不会触发重新拉数据、列表也不收起；
   * 选中账户只决定切到「广告组/创意」时看哪些账户的下级。点账户名才是进入账户调整。 */
  const accountRowSelection = {
    selectedRowKeys: selAccounts,
    onChange: (keys: React.Key[]) => setSelAccounts(keys.map(String)),
    preserveSelectedRowKeys: true,
    columnWidth: 36,
    fixed: true as const,
  };

  const noAccounts = usable.length === 0;
  const cache = result ? readCacheEntry(paramKey) : undefined;
  // 单日：分时走势有数据才显示；多天：始终显示按天走势（横坐标=日期，不让图表消失）
  const showChart =
    isSingleDay
      ? chartRows.some((r) => r.charge > 0 || r.show > 0)
      : (result?.daily?.length ?? 0) > 0 || chartRows.length > 0;

  /** 顶部汇总：有筛选就用筛选后的账户重算，无筛选直接用后端算好的合计 */
  const viewTotals = useMemo<OverviewTotals>(() => {
    if (!keywordTrim) return result?.totals ?? EMPTY_TOTALS;
    return sumTotals(filteredAccounts);
  }, [keywordTrim, result, filteredAccounts]);

  /* —— 6 个月历史异步回补：进度提示 + 手动加速 —— */
  const [backfilling, setBackfilling] = useState(false);
  const runBackfill = async () => {
    setBackfilling(true);
    try {
      const results = await api.post<Array<{ advertiserId: string; ok: boolean; message?: string; dataDays?: number }>>(
        '/api/report/backfill',
        { limit: 8 },
      );
      const ok = results.filter((r) => r.ok).length;
      const firstFail = results.find((r) => !r.ok);
      if (ok > 0) {
        modal.success({
          title: `历史回补完成 ${ok}/${results.length} 个账户`,
          content: firstFail ? `部分失败：${firstFail.advertiserId} ${firstFail.message ?? ''}` : '到「盯盘看板」选择更早的日期即可查看',
        });
        metaReload();
      } else {
        modal.warning({
          title: '本次没有账户回补成功',
          content: firstFail?.message ?? '可能今日异步任务配额已用完（每日 18 个账户，明天自动继续）',
        });
      }
    } catch (err) {
      modal.error({ title: '回补请求失败', content: explainError(err) });
    } finally {
      setBackfilling(false);
    }
  };
  const bf = meta?.backfill;
  const backfillPending = bf ? bf.done < bf.total : false;

  return (
    <div>
      <div className="page-header">
        <h2>盯盘看板</h2>
        <p>多账户投放数据聚合。展示的是本地缓存数据，「拉取数据」手动更新</p>
      </div>

      {noAccounts && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="还没有可用的授权账户"
          description="请先到「接入设置」完成开发者应用配置与广告账户授权。"
        />
      )}

      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 320, maxWidth: 520, flex: '1 1 320px' }}
            placeholder={noAccounts ? '暂无可用账户' : '选择广告账户（默认全部）'}
            value={selected}
            onChange={setSelected}
            disabled={noAccounts}
            maxTagCount="responsive"
            options={usable.map((a) => ({
              value: a.advertiserId,
              label: a.accountName ? `${a.accountName}（${a.advertiserId}）` : a.advertiserId,
            }))}
          />

          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            presets={quickPresets(histMinDate)}
            disabledDate={(d) => d.isAfter(dayjs()) || (histMinDate ? d.isBefore(histMinDate) : false)}
            onChange={(v) => {
              if (v?.[0] && v?.[1]) setRange([v[0], v[1]]);
            }}
          />

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginLeft: 'auto' }}>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              loading={loading}
              disabled={noAccounts}
              onClick={() => void fetchData(paramKey)}
            >
              拉取数据
            </Button>

            <Segmented
              value={autoRefresh ? 'on' : 'off'}
              onChange={(v) => {
                const on = v === 'on';
                setAutoRefresh(on);
                writeAutoRefresh(on);
              }}
              options={[
                { label: '手动刷新', value: 'off' },
                { label: '自动 5 分钟', value: 'on' },
              ]}
            />
          </div>
        </div>

        <div style={{ fontSize: 12, color: '#888780', marginTop: 10 }}>
          {histMinDate ? (
            <>
              历史数据已本地留存（可回溯至 <b>{histMinDate.format('YYYY-MM-DD')}</b>，已积累{' '}
              {meta?.storedDays ?? 0} 天）；今日部分实时查平台。
            </>
          ) : (
            <>历史数据从现在开始本地留存（平台窗口 {meta?.realtimeLookbackDays ?? 7} 天）；今日部分实时查平台。</>
          )}
          {cache && <> 当前为缓存数据（{dayjs(cache.savedAt).format('HH:mm:ss')} 拉取），点「拉取数据」更新。</>}
          {backfillPending && bf && (
            <span style={{ color: '#B27B18', marginLeft: 8 }}>
              ⚡ 6 个月历史回补中：已覆盖 {bf.done}/{bf.total} 个账户（实时接口只开近 7 天，更早历史由异步任务每日补{' '}
              {bf.quotaLimit} 个账户）
              <Button
                size="small"
                type="link"
                icon={<ThunderboltOutlined />}
                loading={backfilling}
                style={{ padding: 0, fontSize: 12 }}
                onClick={() => void runBackfill()}
              >
                立即回补一批
              </Button>
            </span>
          )}
        </div>
      </Card>

      {result && (
        <>
          {isFailedResult(result) && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 12 }}
              message="本次拉取全部失败，下面的 0.00 不是真实数据"
              description={
                <span style={{ fontSize: 12 }}>
                  {result.accounts.find((a) => a.error)?.error ?? '未知错误'}
                  （授权或网络恢复后点「拉取数据」重新获取；失败结果不会写入缓存）
                </span>
              }
            />
          )}
          <div className="metric-grid">
            <MetricCard label="消耗" value={fmtMoney(viewTotals.charge)} unit="元" />
            <MetricCard
              label="千展"
              tip="消耗 ÷ 展示数 × 1000。展示数取素材曝光数（aclick），与点击率同一分母"
              value={viewTotals.impression1kCost > 0 ? fmtMoney(viewTotals.impression1kCost) : '—'}
              unit={viewTotals.impression1kCost > 0 ? '元' : undefined}
            />
            <MetricCard
              label="点击率"
              tip="行为数 ÷ 展示数（素材曝光数 aclick）。快手把「点击」称为行为数；封面点击率是另一个指标"
              value={viewTotals.actionRatio > 0 ? fmtPct(viewTotals.actionRatio) : '—'}
            />
            <MetricCard label="转化率" value={viewTotals.conversionRatio > 0 ? fmtPct(viewTotals.conversionRatio) : '—'} />
            <MetricCard label="激活数" value={viewTotals.activation > 0 ? fmtInt(viewTotals.activation) : '—'} />
            <MetricCard label="激活成本" value={viewTotals.activationCost > 0 ? fmtMoney(viewTotals.activationCost) : '—'} unit={viewTotals.activationCost > 0 ? '元' : undefined} />
            <MetricCard label="注册数" value={viewTotals.registerCount > 0 ? fmtInt(viewTotals.registerCount) : '—'} />
            <MetricCard label="注册成本" value={viewTotals.registerCost > 0 ? fmtMoney(viewTotals.registerCost) : '—'} unit={viewTotals.registerCost > 0 ? '元' : undefined} />
            <MetricCard label="付费次数" value={viewTotals.payCount > 0 ? fmtInt(viewTotals.payCount) : '—'} />
            <MetricCard label="付费成本" value={viewTotals.payCost > 0 ? fmtMoney(viewTotals.payCost) : '—'} unit={viewTotals.payCost > 0 ? '元' : undefined} />
            <MetricCard label="首日付费次数" value={viewTotals.payFirstDayCount > 0 ? fmtInt(viewTotals.payFirstDayCount) : '—'} />
            <MetricCard label="首日付费成本" value={viewTotals.payFirstDayCost > 0 ? fmtMoney(viewTotals.payFirstDayCost) : '—'} unit={viewTotals.payFirstDayCost > 0 ? '元' : undefined} />
          </div>

          {showChart && (
            <Card
              size="small"
              title={
                <span>
                  {isSingleDay ? '分时走势' : '按天走势'}
                  <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 'normal', marginLeft: 8 }}>
                    {range[0].format('YYYY-MM-DD')}
                    {isSingleDay ? '' : ` ~ ${range[1].format('YYYY-MM-DD')}`}
                    {keywordTrim ? ` · 已按筛选重算（${filteredAccounts.length} 个账户）` : ''}
                  </Typography.Text>
                </span>
              }
              style={{ marginBottom: 16 }}
              extra={
                <Space size={8}>
                  <Select
                    size="small"
                    style={{ width: 130 }}
                    value={barMetric}
                    onChange={setBarMetric}
                    options={TREND_METRICS.map((m) => ({ value: m.key, label: m.label }))}
                  />
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>+</Typography.Text>
                  <Select
                    size="small"
                    style={{ width: 130 }}
                    value={lineMetric}
                    onChange={setLineMetric}
                    options={TREND_METRICS.map((m) => ({ value: m.key, label: m.label }))}
                  />
                  <Tooltip title={chartCollapsed ? '展开走势图' : '收起走势图'}>
                    <Button
                      size="small"
                      type="text"
                      aria-label={chartCollapsed ? '展开走势图' : '收起走势图'}
                      icon={chartCollapsed ? <DownOutlined /> : <UpOutlined />}
                      onClick={() => setChartCollapsed((v) => !v)}
                    />
                  </Tooltip>
                </Space>
              }
            >
              {!chartCollapsed && <ReactECharts option={trendOption} style={{ height: 340 }} notMerge />}
            </Card>
          )}

          <Card
            size="small"
            title={
              <Space size={10} align="center" wrap>
                <OptimizeButtons
                  advertiserIds={optimizeScope}
                  scopeHint={
                    selAccounts.length
                      ? `扫描已勾选的 ${optimizeScope.length} 个账户（账户表勾选）`
                      : `扫描当前筛选后的 ${optimizeScope.length} 个账户（未勾选 = 全部）`
                  }
                  onDone={() => {
                    void fetchData(paramKey);
                    if (detailLevel !== 'account') hier.reload();
                  }}
                />
                <span>
                  {detailLevel === 'account'
                    ? `账户明细（${
                        keywordTrim ? `${filteredAccounts.length} / ${result.accounts.length}` : result.accounts.length
                      } 个）`
                    : detailLevel === 'campaign'
                      ? `计划明细（${campaignRows.length} 个计划 · ${hierAccounts.length} 个账户）`
                      : detailLevel === 'unit'
                        ? `广告组明细（${unitRows.length} 个组 · ${hierAccounts.length} 个账户）`
                        : `创意明细（${creativeRows.length} 个创意 · ${hierAccounts.length} 个账户）`}
                  <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 'normal' }}>
                    {' '}
                    {detailLevel === 'account'
                      ? '—— 点击账户名进入该账户调整；勾选左侧方框只筛选「计划/广告组/创意」视图的账户范围（不勾 = 全部，不影响上方数据）'
                      : `—— 指标为 ${hierStart} ~ ${hierEnd} 合计；点账户名进入下钻调整`}
                  </Typography.Text>
                </span>
              </Space>
            }
            extra={
              <Space size={8} wrap>
                <Segmented
                  size="small"
                  value={detailLevel}
                  onChange={(v) => {
                    const lv = v as DetailLevel;
                    setDetailLevel(lv);
                    writeDetailLevel(lv);
                  }}
                  options={[
                    { label: '账户', value: 'account' },
                    { label: '计划', value: 'campaign' },
                    { label: '广告组', value: 'unit' },
                    { label: '创意', value: 'creative' },
                  ]}
                />
                <Input
                  allowClear
                  size="small"
                  style={{ width: 210 }}
                  prefix={<SearchOutlined style={{ color: '#B8B5AC' }} />}
                  placeholder={
                    detailLevel === 'account'
                      ? '搜索账户名 / 账户 ID'
                      : detailLevel === 'campaign'
                        ? '搜索账户 / 计划'
                        : detailLevel === 'unit'
                          ? '搜索账户 / 计划 / 广告组'
                          : '搜索账户 / 组 / 创意'
                  }
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
                {detailLevel === 'account' ? board.toolbar : hierView.board.toolbar}
                {detailLevel !== 'account' && (
                  <Tooltip title="重新拉取层级结构（预算/状态）与区间指标">
                    <Button size="small" icon={<ReloadOutlined />} loading={hier.loading} onClick={hier.reload} />
                  </Tooltip>
                )}
              </Space>
            }
          >
            {detailLevel === 'account' ? (
              <Table<OverviewAccountRow>
                rowKey="advertiserId"
                size="small"
                columns={board.columns}
                components={board.tableComponents}
                rowSelection={accountRowSelection}
                dataSource={filteredAccounts}
                pagination={false}
                scroll={{ x: 1600 }}
                locale={{
                  emptyText: keywordTrim ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={`没有匹配「${keyword.trim()}」的账户`}
                    />
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有账户数据" />
                  ),
                }}
                footer={() => (
                  <span style={{ fontSize: 12, color: '#888780' }}>
                    数据获取时间：{dayjs(cache?.savedAt ?? result.fetchedAt).format('YYYY-MM-DD HH:mm:ss')}
                    {keywordTrim && ` · 顶部汇总为筛选后 ${filteredAccounts.length} 个账户的合计`}
                  </span>
                )}
              />
            ) : (
              <>
                {hierRangeClamped && (
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 6 }}>
                    层级报表平台只开近 7 天，指标已按 {hierStart} ~ {hierEnd} 统计（上方账户合计仍按所选区间）。
                  </Typography.Text>
                )}
                {hier.loading && (
                  <Typography.Text style={{ fontSize: 12, display: 'block', marginBottom: 6, color: '#534AB7' }}>
                    正在拉取 {hier.progress.done}/{hier.progress.total} 个账户的{levelLabel}数据…（首次较慢，之后走本地缓存）
                  </Typography.Text>
                )}
                {hier.failures.length > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 8 }}
                    message={`${hier.failures.length} 个账户的层级数据没拉到`}
                    description={
                      <span style={{ fontSize: 12 }}>
                        {hier.failures
                          .slice(0, 3)
                          .map((f) => `${f.advertiserId}：${f.message}`)
                          .join('；')}
                        {hier.failures.length > 3 ? ` 等 ${hier.failures.length} 个` : ''}
                        （其余账户的数据不受影响，可点右上角刷新重试）
                      </span>
                    }
                  />
                )}
                {hierEmptyAccounts.length > 0 && (
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 6 }}>
                    {hierEmptyAccounts.length} 个账户没有返回{levelLabel}列表：
                    {hierEmptyAccounts
                      .slice(0, 3)
                      .map((a) => a.accountName ?? a.advertiserId)
                      .join('、')}
                    {hierEmptyAccounts.length > 3 ? ' 等' : ''}
                    （全自动投放账户的结构由平台托管，接口不下发层级列表，只能看账户级数据）
                  </Typography.Text>
                )}
                {/* 批量启停工具条：有勾选时出现 */}
                {hierView.selCount > 0 && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <Typography.Text style={{ fontSize: 12 }}>
                      已选 {hierView.selCount} 个{levelLabel}
                    </Typography.Text>
                    <Button
                      size="small"
                      type="primary"
                      disabled={hierView.selRows.length === 0}
                      loading={hierView.selRows.some((r) => statusBusy.has(hierRowKey(r)))}
                      onClick={() => void setHierStatus(hierView.selRows, 'RUN')}
                    >
                      批量开启
                    </Button>
                    <Button
                      size="small"
                      disabled={hierView.selRows.length === 0}
                      loading={hierView.selRows.some((r) => statusBusy.has(hierRowKey(r)))}
                      onClick={() => void setHierStatus(hierView.selRows, 'PAUSE')}
                    >
                      批量暂停
                    </Button>
                    <Button size="small" type="text" onClick={hierView.clearSel}>
                      取消选择
                    </Button>
                  </div>
                )}
                {/* 层层嵌套提示 */}
                {selAccounts.length > 0 && (
                  <Tag closable onClose={() => setSelAccounts([])} style={{ fontSize: 12, marginBottom: 8 }}>
                    已按选中的 {selAccounts.length} 个账户过滤
                  </Tag>
                )}
                {detailLevel !== 'campaign' && selCampaigns.length > 0 && (
                  <Tag closable onClose={() => setSelCampaigns([])} style={{ fontSize: 12, marginBottom: 8 }}>
                    已按选中的 {selCampaigns.length} 个计划过滤
                  </Tag>
                )}
                {detailLevel === 'creative' && selUnits.length > 0 && (
                  <Tag closable onClose={() => setSelUnits([])} style={{ fontSize: 12, marginBottom: 8 }}>
                    已按选中的 {selUnits.length} 个广告组过滤（含下级创意）
                  </Tag>
                )}
                <Table<HierRow>
                  rowKey={(r) => hierRowKey(r)}
                  size="small"
                  columns={hierView.board.columns}
                  components={hierView.board.tableComponents}
                  rowSelection={hierView.rowSelection}
                  dataSource={hierView.rows}
                  loading={hier.loading && hier.rows.length === 0}
                  pagination={{ pageSize: 50, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
                  scroll={{ x: hierView.scrollX }}
                  locale={{
                    emptyText: hier.loading ? (
                      <span style={{ fontSize: 12 }}>正在拉取层级数据…</span>
                    ) : (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={
                          keywordTrim
                            ? `没有匹配「${keyword.trim()}」的${levelLabel}`
                            : `所选账户下没有${levelLabel}数据`
                        }
                      />
                    ),
                  }}
                  footer={() => (
                    <span style={{ fontSize: 12, color: '#888780' }}>
                      数据获取时间：
                      {hier.savedAt ? dayjs(hier.savedAt).format('YYYY-MM-DD HH:mm:ss') : '—'}
                      {keywordTrim && ` · 已按关键字筛出 ${hierView.rows.length} 条`}
                      {detailLevel !== 'campaign' && selCampaigns.length > 0 && ` · 已按选中计划过滤`}
                      {detailLevel === 'creative' && selUnits.length > 0 && ` · 已按选中广告组过滤`}
                      {hier.rows.length > 0 && !hier.loading && ' · 结构数据 5 分钟内复用，指标按区间重新拉取'}
                    </span>
                  )}
                />
              </>
            )}
          </Card>
        </>
      )}

      {!result && !noAccounts && (
        <Card size="small">
          <Empty description={loading ? '数据加载中…' : '暂无数据，点「拉取数据」开始查看投放情况'} />
        </Card>
      )}

      {drill && (
        <AccountDrawer
          open
          advertiserId={drill}
          accountName={result?.accounts.find((a) => a.advertiserId === drill)?.accountName ?? null}
          readOnly={readOnlySet.has(drill)}
          range={[startDate, endDate]}
          onClose={() => setDrill(null)}
        />
      )}
    </div>
  );
}

function MetricCard(props: { label: string; value: string; unit?: string; tip?: string }) {
  const { label, value, unit, tip } = props;
  return (
    <div className="metric-card">
      <div className="label">
        {label}
        {tip && (
          <Tooltip title={tip}>
            <QuestionCircleOutlined style={{ fontSize: 11, color: '#B8B5AC', marginLeft: 4, cursor: 'help' }} />
          </Tooltip>
        )}
      </div>
      <div className="value">
        {value}
        {unit && <span className="unit">{unit}</span>}
      </div>
    </div>
  );
}

/** 轻量包装：失败静默（accounts/meta 拉不到时页面已有兜底提示）；reload 手动重拉 */
function useQuerySilent<T>(path: string): { data: T | undefined; reload: () => void } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api.get<T>(path).then((d) => alive && setData(d)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [path, tick]);
  return { data, reload: () => setTick((t) => t + 1) };
}
