import { ReloadOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, explainError } from '../../api/client';

/* ------------------------------------------------------------------
 * 盯盘看板「进入账户」抽屉：账户 → 计划 → 广告组 → 创意 逐层下钻。
 *
 * 数据两路合并：
 *   结构（名称/状态/预算/出价/时段）← /api/manage/structure
 *   指标（消耗/展示/点击率/转化…） ← /api/report/level/:level
 * 平台层级报表同样只开近 7 天，超出部分自动裁到窗口起点并在页头说明。
 *
 * 🚫 代投白名单账户：整个抽屉的操作区隐藏（后端同样拦截，双保险）。
 * ------------------------------------------------------------------ */

interface StructureItem {
  id: string;
  name: string | null;
  putStatus: number;
  campaignId: string | null;
  unitId: string | null;
  dayBudgetYuan: number;
  bidYuan: number;
  bidType: number | null;
  scheduleTime: string | null;
  putStatusText: string;
}

/** /api/report/level/:level 返回的指标行（只取下钻用得到的字段） */
interface LevelMetricRow {
  campaignId: string | null;
  unitId: string | null;
  creativeId: string | null;
  charge: number;
  show: number;
  bclick: number;
  conversionNum: number;
  activation: number;
}

type Level = 'campaign' | 'unit' | 'creative';

interface DrillRow {
  item: StructureItem;
  charge: number;
  show: number;
  click: number;
  clickRatio: number;
  conversionNum: number;
  conversionRatio: number;
  activation: number;
  activationCost: number;
  hasMetric: boolean;
}

const LEVEL_LABEL: Record<Level, string> = { campaign: '计划', unit: '广告组', creative: '创意' };
const DAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const BID_TYPE_TEXT: Record<number, string> = {
  1: 'CPM',
  2: 'CPC',
  6: 'OCPC',
  10: 'OCPM',
  12: '最大转化',
};

const fmtMoney = (n: number) =>
  n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n: number) => Math.round(n).toLocaleString('zh-CN');
const fmtPct = (n: number) => (n > 0 ? `${(n * 100).toFixed(2)}%` : '—');

/** 把 24*7 的 0/1 串解析成布尔网格；解析失败按全投放处理 */
function parseSchedule(s: string | null): boolean[] {
  const grid = new Array(168).fill(true);
  if (s && s.length === 168 && /^[01]+$/.test(s)) {
    for (let i = 0; i < 168; i += 1) grid[i] = s[i] === '1';
  }
  return grid;
}

/* ---------------- 时段编辑弹窗 ---------------- */

function ScheduleEditorModal({
  open,
  unit,
  saving,
  onCancel,
  onSave,
}: {
  open: boolean;
  unit: StructureItem | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (scheduleTime: string) => void;
}) {
  const [grid, setGrid] = useState<boolean[]>(() => parseSchedule(unit?.scheduleTime ?? null));

  useEffect(() => {
    if (open) setGrid(parseSchedule(unit?.scheduleTime ?? null));
  }, [open, unit]);

  const toggle = (idx: number) => {
    setGrid((p) => {
      const next = [...p];
      next[idx] = !next[idx];
      return next;
    });
  };

  const applyPreset = (preset: 'all' | 'none' | 'weekday' | 'weekend' | 'daytime') => {
    setGrid((prev) => {
      const next = [...prev];
      for (let day = 0; day < 7; day += 1) {
        for (let hour = 0; hour < 24; hour += 1) {
          const idx = day * 24 + hour;
          if (preset === 'all') next[idx] = true;
          else if (preset === 'none') next[idx] = false;
          else if (preset === 'weekday') next[idx] = day < 5;
          else if (preset === 'weekend') next[idx] = day >= 5;
          else next[idx] = hour >= 8 && hour <= 23;
        }
      }
      return next;
    });
  };

  const onHours = grid.filter(Boolean).length;

  return (
    <Modal
      open={open}
      title={`修改投放时段 —— ${unit?.name ?? ''}`}
      onCancel={onCancel}
      width={640}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
        <Button
          key="save"
          type="primary"
          loading={saving}
          onClick={() => onSave(grid.map((v) => (v ? '1' : '0')).join(''))}
        >
          保存时段（{onHours} 小时）
        </Button>,
      ]}
    >
      <Space wrap size={6} style={{ marginBottom: 10 }}>
        <Button size="small" onClick={() => applyPreset('all')}>全时段</Button>
        <Button size="small" onClick={() => applyPreset('weekday')}>仅工作日</Button>
        <Button size="small" onClick={() => applyPreset('weekend')}>仅周末</Button>
        <Button size="small" onClick={() => applyPreset('daytime')}>每天 8-24 点</Button>
        <Button size="small" onClick={() => applyPreset('none')}>清空</Button>
      </Space>
      <div className="schedule-grid">
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <Typography.Text key={h} type="secondary" style={{ fontSize: 9, textAlign: 'center' }}>
            {h}
          </Typography.Text>
        ))}
        {DAY_LABELS.map((label, day) => (
          <ScheduleRow
            key={label}
            label={label}
            day={day}
            grid={grid}
            onToggle={toggle}
          />
        ))}
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 8 }}>
        点击格子切换该小时是否投放。注意：清空全部时段视为「全时段投放」（平台规则）。
      </Typography.Text>
    </Modal>
  );
}

function ScheduleRow({
  label,
  day,
  grid,
  onToggle,
}: {
  label: string;
  day: number;
  grid: boolean[];
  onToggle: (idx: number) => void;
}) {
  const cells = [];
  cells.push(
    <Typography.Text key="l" style={{ fontSize: 12, gridColumn: '1' }}>
      周{label}
    </Typography.Text>,
  );
  for (let hour = 0; hour < 24; hour += 1) {
    const idx = day * 24 + hour;
    cells.push(
      <button
        key={hour}
        type="button"
        className={`schedule-cell${grid[idx] ? ' on' : ''}`}
        onClick={() => onToggle(idx)}
        title={`周${label} ${hour}:00 - ${hour + 1}:00`}
      />,
    );
  }
  return <>{cells}</>;
}

/* ---------------- 数字编辑弹窗（预算 / 出价） ---------------- */

function NumberEditModal({
  open,
  title,
  label,
  min,
  note,
  initialValue,
  saving,
  onCancel,
  onSave,
}: {
  open: boolean;
  title: string;
  label: string;
  min: number;
  note?: string;
  initialValue: number;
  saving: boolean;
  onCancel: () => void;
  onSave: (value: number) => void;
}) {
  const [value, setValue] = useState<number | null>(initialValue);
  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);
  return (
    <Modal
      open={open}
      title={title}
      onCancel={onCancel}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={onCancel}>取消</Button>,
        <Button key="save" type="primary" loading={saving} disabled={value == null} onClick={() => onSave(value as number)}>
          保存
        </Button>,
      ]}
    >
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Space>
          <Typography.Text style={{ fontSize: 13 }}>{label}</Typography.Text>
          <InputNumber
            value={value}
            min={min}
            max={100000000}
            precision={0}
            step={100}
            addonAfter="元"
            style={{ width: 180 }}
            onChange={(v) => setValue(v)}
          />
        </Space>
        {note && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {note}
          </Typography.Text>
        )}
      </Space>
    </Modal>
  );
}

/* ---------------- 批量数值编辑弹窗（预算 / 出价） ---------------- */

type NumberMode = 'set' | 'percent';

function BatchNumberModal({
  open,
  title,
  unitLabel,
  mode,
  value,
  preview,
  note,
  extra,
  saving,
  onModeChange,
  onValueChange,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  unitLabel: string;
  mode: NumberMode;
  value: number | null;
  preview: string[];
  note?: ReactNode;
  extra?: ReactNode;
  saving: boolean;
  onModeChange: (m: NumberMode) => void;
  onValueChange: (v: number | null) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      width={560}
      onCancel={onCancel}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
        <Button key="ok" type="primary" loading={saving} disabled={value == null} onClick={onConfirm}>
          确认下发
        </Button>,
      ]}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Segmented
          value={mode}
          onChange={(v) => onModeChange(v as NumberMode)}
          options={[
            { label: '统一设为', value: 'set' },
            { label: '按现价调整 %', value: 'percent' },
          ]}
        />
        <Space>
          <Typography.Text style={{ fontSize: 13 }}>
            {mode === 'set' ? `统一${unitLabel}` : `调整幅度`}
          </Typography.Text>
          <InputNumber
            value={value}
            min={mode === 'set' ? 0 : -90}
            max={mode === 'set' ? 100000000 : 1000}
            step={mode === 'set' ? 100 : 5}
            addonAfter={mode === 'set' ? '元' : '%'}
            style={{ width: 180 }}
            onChange={(v) => onValueChange(v)}
          />
        </Space>
        {extra}
        {preview.length > 0 && (
          <div style={{ fontSize: 12, lineHeight: 1.7, color: 'rgba(128,128,128,.95)' }}>
            <div style={{ marginBottom: 2 }}>生效预览（前 3 条）：</div>
            {preview.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}
        {note && (
          <Typography.Text type="secondary" style={{ fontSize: 11, lineHeight: 1.6 }}>
            {note}
          </Typography.Text>
        )}
      </Space>
    </Modal>
  );
}

/* ---------------- 批量改名弹窗 ---------------- */

type RenameMode = 'prefix' | 'suffix' | 'replace';

function BatchRenameModal({
  open,
  levelLabel,
  count,
  mode,
  textA,
  textB,
  preview,
  saving,
  onModeChange,
  onTextAChange,
  onTextBChange,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  levelLabel: string;
  count: number;
  mode: RenameMode;
  textA: string;
  textB: string;
  preview: string[];
  saving: boolean;
  onModeChange: (m: RenameMode) => void;
  onTextAChange: (v: string) => void;
  onTextBChange: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      title={`批量改${levelLabel}名（${count} 条）`}
      width={560}
      onCancel={onCancel}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
        <Button key="ok" type="primary" loading={saving} onClick={onConfirm}>
          确认改名
        </Button>,
      ]}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Segmented
          value={mode}
          onChange={(v) => onModeChange(v as RenameMode)}
          options={[
            { label: '加前缀', value: 'prefix' },
            { label: '加后缀', value: 'suffix' },
            { label: '查找替换', value: 'replace' },
          ]}
        />
        {mode === 'replace' ? (
          <Space>
            <Input placeholder="查找" value={textA} onChange={(e) => onTextAChange(e.target.value)} style={{ width: 160 }} />
            <Typography.Text>→</Typography.Text>
            <Input placeholder="替换为（可留空 = 删除）" value={textB} onChange={(e) => onTextBChange(e.target.value)} style={{ width: 200 }} />
          </Space>
        ) : (
          <Input
            placeholder={mode === 'prefix' ? '在名称前加上…' : '在名称后加上…'}
            value={textA}
            onChange={(e) => onTextAChange(e.target.value)}
            style={{ width: 320 }}
          />
        )}
        {preview.length > 0 && (
          <div style={{ fontSize: 12, lineHeight: 1.7, color: 'rgba(128,128,128,.95)' }}>
            <div style={{ marginBottom: 2 }}>改名预览（前 3 条）：</div>
            {preview.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          名称上限 100 字；平台不允许同名（同计划下组名唯一）。改名会逐条下发，逐条回报成败。
        </Typography.Text>
      </Space>
    </Modal>
  );
}

/* ---------------- 主抽屉 ---------------- */

export function AccountDrawer({
  open,
  advertiserId,
  accountName,
  readOnly,
  range,
  onClose,
}: {
  open: boolean;
  advertiserId: string;
  accountName: string | null;
  readOnly: boolean;
  range: [string, string];
  onClose: () => void;
}) {
  const { modal, message } = App.useApp();

  const [level, setLevel] = useState<Level>('campaign');
  const [campaign, setCampaign] = useState<StructureItem | null>(null);
  const [unit, setUnit] = useState<StructureItem | null>(null);
  const [structure, setStructure] = useState<StructureItem[]>([]);
  const [metricMap, setMetricMap] = useState<Map<string, LevelMetricRow>>(new Map());
  const [loading, setLoading] = useState(false);
  const [opLoading, setOpLoading] = useState(false);

  // 数字编辑弹窗
  const [budgetEdit, setBudgetEdit] = useState<{ item: StructureItem; isCampaign: boolean } | null>(null);
  const [bidEdit, setBidEdit] = useState<StructureItem | null>(null);
  const [scheduleEdit, setScheduleEdit] = useState<StructureItem | null>(null);

  // 多选 + 批量操作
  const [selIds, setSelIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchKind, setBatchKind] = useState<null | 'budget' | 'bid'>(null);
  const [batchMode, setBatchMode] = useState<NumberMode>('percent');
  const [batchValue, setBatchValue] = useState<number | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameMode, setRenameMode] = useState<RenameMode>('suffix');
  const [renameA, setRenameA] = useState('');
  const [renameB, setRenameB] = useState('');

  // 层级报表只有近 7 天：起点超出窗口就裁到窗口
  const today = dayjs().format('YYYY-MM-DD');
  const minDrillDate = dayjs().subtract(6, 'day').format('YYYY-MM-DD');
  const drillStart = range[0] < minDrillDate ? minDrillDate : range[0];
  const drillEnd = range[1] > today ? today : range[1];
  const rangeClamped = drillStart !== range[0] || drillEnd !== range[1];

  const load = useCallback(async () => {
    if (!open || !advertiserId) return;
    setLoading(true);
    try {
      const body: Record<string, unknown> = {
        advertiserId,
        level,
        ...(level === 'unit' && campaign ? { campaignId: campaign.id } : {}),
        ...(level === 'creative' && unit ? { unitId: unit.id } : {}),
      };
      const items = await api.post<StructureItem[]>('/api/manage/structure', body);
      const metricBody: Record<string, unknown> = {
        advertiserId,
        startDate: drillStart,
        endDate: drillEnd,
        granularity: 'DAILY',
        pageSize: 2000,
      };
      if (level === 'unit' && campaign) metricBody.campaignIds = [campaign.id];
      if (level === 'creative' && unit) metricBody.unitIds = [unit.id];
      const page = await api
        .post<{ rows: LevelMetricRow[] }>('/api/report/level/' + level, metricBody)
        .catch(() => ({ rows: [] as LevelMetricRow[] }));

      // 区间可能跨多天：按实体 ID 聚合计数，比率由聚合计数现算
      const map = new Map<string, LevelMetricRow>();
      for (const r of page.rows ?? []) {
        const key =
          level === 'campaign' ? r.campaignId : level === 'unit' ? r.unitId : r.creativeId;
        if (!key) continue;
        const prev = map.get(key);
        if (prev) {
          prev.charge += r.charge;
          prev.show += r.show;
          prev.bclick += r.bclick;
          prev.conversionNum += r.conversionNum;
          prev.activation += r.activation;
        } else {
          map.set(key, { ...r });
        }
      }
      setStructure(items ?? []);
      setMetricMap(map);
    } catch (err) {
      modal.error({ title: '层级数据读取失败', content: explainError(err) });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, advertiserId, level, campaign?.id, unit?.id, drillStart, drillEnd]);

  useEffect(() => {
    void load();
  }, [load]);

  // 关闭时重置下钻层级
  useEffect(() => {
    if (!open) {
      setLevel('campaign');
      setCampaign(null);
      setUnit(null);
      setStructure([]);
      setMetricMap(new Map());
      setSelIds([]);
      setBatchKind(null);
      setRenameOpen(false);
    }
  }, [open]);

  const rows: DrillRow[] = useMemo(
    () =>
      structure.map((item) => {
        const m = metricMap.get(item.id);
        const clickRatio = m && m.show > 0 ? m.bclick / m.show : 0;
        return {
          item,
          charge: m?.charge ?? 0,
          show: m?.show ?? 0,
          click: m?.bclick ?? 0,
          clickRatio,
          conversionNum: m?.conversionNum ?? 0,
          conversionRatio: m && m.bclick > 0 ? m.conversionNum / m.bclick : 0,
          activation: m?.activation ?? 0,
          activationCost: m && m.activation > 0 ? m.charge / m.activation : 0,
          hasMetric: Boolean(m),
        };
      }),
    [structure, metricMap],
  );

  const setStatus = async (item: StructureItem, action: 'RUN' | 'PAUSE' | 'DELETE') => {
    if (action === 'DELETE') {
      const label = LEVEL_LABEL[level];
      modal.confirm({
        title: `删除${label}「${item.name ?? item.id}」？`,
        content: '删除后不可恢复，其下所有层级（如组/创意）会一并失效。',
        okText: '确认删除',
        okButtonProps: { danger: true },
        onOk: () => doSetStatus(item, 'DELETE'),
      });
      return;
    }
    await doSetStatus(item, action);
  };

  const doSetStatus = async (item: StructureItem, action: 'RUN' | 'PAUSE' | 'DELETE') => {
    setOpLoading(true);
    try {
      const r = await api.post<{ succeeded: string[]; errors: unknown[] }>('/api/manage/status', {
        advertiserId,
        level,
        ids: [item.id],
        action,
      });
      if (r.errors?.length > 0) {
        modal.warning({
          title: '平台返回部分失败',
          content: JSON.stringify(r.errors).slice(0, 400),
        });
      } else {
        message.success(action === 'RUN' ? '已开启投放' : action === 'PAUSE' ? '已暂停' : '已删除');
      }
      void load();
    } catch (err) {
      modal.error({ title: '状态调整失败', content: explainError(err) });
    } finally {
      setOpLoading(false);
    }
  };

  const saveBudget = async (budgetYuan: number) => {
    if (!budgetEdit) return;
    setOpLoading(true);
    try {
      if (budgetEdit.isCampaign) {
        await api.post('/api/manage/campaign-budget', {
          advertiserId,
          campaignId: budgetEdit.item.id,
          budgetYuan,
        });
      } else {
        await api.post('/api/manage/unit-budget', {
          advertiserId,
          unitId: budgetEdit.item.id,
          budgetYuan,
        });
      }
      message.success('预算已更新');
      setBudgetEdit(null);
      void load();
    } catch (err) {
      modal.error({ title: '预算修改失败', content: explainError(err) });
    } finally {
      setOpLoading(false);
    }
  };

  const saveBid = async (bidYuan: number) => {
    if (!bidEdit) return;
    setOpLoading(true);
    try {
      await api.post('/api/manage/unit-bid', {
        advertiserId,
        unitIds: [bidEdit.id],
        bidYuan,
      });
      message.success('出价已更新');
      setBidEdit(null);
      void load();
    } catch (err) {
      modal.error({ title: '出价修改失败', content: explainError(err) });
    } finally {
      setOpLoading(false);
    }
  };

  const saveSchedule = async (scheduleTime: string) => {
    if (!scheduleEdit) return;
    setOpLoading(true);
    try {
      await api.post('/api/manage/unit-schedule', {
        advertiserId,
        unitId: scheduleEdit.id,
        scheduleTime,
      });
      message.success('投放时段已更新');
      setScheduleEdit(null);
      void load();
    } catch (err) {
      modal.error({ title: '时段修改失败', content: explainError(err) });
    } finally {
      setOpLoading(false);
    }
  };

  const drillInto = (item: StructureItem) => {
    if (level === 'campaign') {
      setCampaign(item);
      setUnit(null);
      setLevel('unit');
    } else if (level === 'unit') {
      setUnit(item);
      setLevel('creative');
    }
  };

  /* ---------------- 多选与批量操作 ---------------- */

  // 切层级/下钻后，原来的勾选不再有意义
  useEffect(() => {
    setSelIds([]);
  }, [level, campaign?.id, unit?.id]);

  const selSet = useMemo(() => new Set(selIds), [selIds]);
  const selRows = useMemo(() => rows.filter((r) => selSet.has(r.item.id)), [rows, selSet]);
  const nameOfId = useMemo(() => new Map(rows.map((r) => [r.item.id, r.item.name ?? r.item.id])), [rows]);

  /** 批量结果统一回报：全成功 toast，有失败弹窗逐条列（不把部分失败当成功） */
  const reportBatch = (
    label: string,
    res: { total: number; ok: number; results: Array<{ id: string; ok: boolean; message?: string }> },
  ) => {
    if (!res) return;
    if (res.ok === res.total) {
      message.success(`${label}成功 ${res.ok} 条`);
      return;
    }
    const failed = res.results.filter((r) => !r.ok).slice(0, 12);
    modal.warning({
      title: `${label}：成功 ${res.ok} / ${res.total} 条`,
      width: 520,
      content: (
        <div style={{ fontSize: 12, lineHeight: 1.7, maxHeight: 240, overflow: 'auto' }}>
          {failed.map((f) => (
            <div key={f.id} style={{ marginBottom: 2 }}>
              · {nameOfId.get(f.id) ?? f.id}：{f.message ?? '平台未返回原因'}
            </div>
          ))}
          {res.results.filter((r) => !r.ok).length > failed.length && <div>… 其余失败项略</div>}
        </div>
      ),
    });
  };

  const doBatchStatus = async (action: 'RUN' | 'PAUSE' | 'DELETE') => {
    const ids = selIds.filter((id) => {
      const row = rows.find((r) => r.item.id === id);
      return row && row.item.putStatus !== 3;
    });
    if (ids.length === 0) {
      message.info('选中的都已删除，无可操作项');
      return;
    }
    const label = LEVEL_LABEL[level];
    const run = async () => {
      setBatchBusy(true);
      try {
        const r = await api.post<{ succeeded: string[]; errors: unknown[] }>('/api/manage/status', {
          advertiserId,
          level,
          ids,
          action,
        });
        if (r.errors?.length) {
          modal.warning({ title: `平台返回部分失败（${r.errors.length} 条）`, content: JSON.stringify(r.errors).slice(0, 500) });
        } else {
          message.success(action === 'RUN' ? `已开启 ${ids.length} 个${label}` : action === 'PAUSE' ? `已暂停 ${ids.length} 个${label}` : `已删除 ${ids.length} 个${label}`);
        }
        setSelIds([]);
        void load();
      } catch (err) {
        modal.error({ title: '批量调整失败', content: explainError(err) });
      } finally {
        setBatchBusy(false);
      }
    };
    if (action === 'DELETE') {
      modal.confirm({
        title: `删除选中的 ${ids.length} 个${label}？`,
        content: '删除后不可恢复，其下所有层级（组/创意）会一并失效。',
        okText: '确认删除',
        okButtonProps: { danger: true },
        onOk: run,
      });
      return;
    }
    await run();
  };

  /** 批量预算/出价：把「统一设为 / 按现价 ±%」算成每条的目标值 */
  const batchTargets = useMemo(() => {
    if (!batchKind || batchValue == null) return [];
    const isBudget = batchKind === 'budget';
    const out: Array<{ id: string; name: string; from: number; to: number; skip?: string }> = [];
    for (const r of selRows) {
      if (r.item.putStatus === 3) continue;
      const from = isBudget ? r.item.dayBudgetYuan : r.item.bidYuan;
      let to = from;
      if (batchMode === 'set') to = batchValue;
      else {
        if (from === 0) {
          out.push({ id: r.item.id, name: r.item.name ?? r.item.id, from, to: 0, skip: '当前为「不限/未设」，不参与比例调整' });
          continue;
        }
        to = Math.round(from * (1 + batchValue / 100) * 100) / 100;
      }
      if (to < 0) to = 0;
      out.push({ id: r.item.id, name: r.item.name ?? r.item.id, from, to });
    }
    return out;
  }, [batchKind, batchMode, batchValue, selRows]);

  const batchPreview = useMemo(
    () =>
      batchTargets
        .filter((t) => !t.skip)
        .slice(0, 3)
        .map((t) => `${t.name}：${fmtMoney(t.from)} → ${fmtMoney(t.to)} 元`),
    [batchTargets],
  );

  const submitBatchNumber = async () => {
    if (!batchKind || batchValue == null) return;
    const targets = batchTargets.filter((t) => !t.skip);
    if (targets.length === 0) {
      message.warning('没有可下发的行（可能都是「不限」或已删除）');
      return;
    }
    setBatchBusy(true);
    try {
      const res =
        batchKind === 'budget'
          ? await api.post<{ total: number; ok: number; results: Array<{ id: string; ok: boolean; message?: string }> }>(
              '/api/manage/batch-budget',
              {
                advertiserId,
                level: level === 'unit' ? 'unit' : 'campaign',
                items: targets.map((t) => ({ id: t.id, budgetYuan: t.to })),
              },
            )
          : await api.post<{ total: number; ok: number; results: Array<{ id: string; ok: boolean; message?: string }> }>(
              '/api/manage/batch-bid',
              { advertiserId, items: targets.map((t) => ({ unitId: t.id, bidYuan: t.to })) },
            );
      reportBatch(batchKind === 'budget' ? '批量改预算' : '批量改出价', res);
      setBatchKind(null);
      setSelIds([]);
      void load();
    } catch (err) {
      modal.error({ title: '批量下发失败', content: explainError(err) });
    } finally {
      setBatchBusy(false);
    }
  };

  /** 批量改名预览 & 下发 */
  const renameTargets = useMemo(() => {
    return selRows
      .filter((r) => r.item.putStatus !== 3)
      .map((r) => {
        const oldName = r.item.name ?? '';
        let nextName = oldName;
        if (renameMode === 'prefix') nextName = `${renameA}${oldName}`;
        else if (renameMode === 'suffix') nextName = `${oldName}${renameA}`;
        else nextName = renameA ? oldName.split(renameA).join(renameB) : oldName;
        return { id: r.item.id, oldName, nextName: nextName.slice(0, 100) };
      })
      .filter((t) => t.nextName && t.nextName !== t.oldName);
  }, [selRows, renameMode, renameA, renameB]);

  const submitBatchRename = async () => {
    if (renameTargets.length === 0) {
      message.warning('没有需要改名的行（名字没变化或都是已删除）');
      return;
    }
    setBatchBusy(true);
    try {
      const res = await api.post<{ total: number; ok: number; results: Array<{ id: string; ok: boolean; message?: string }> }>(
        '/api/manage/batch-rename',
        { advertiserId, level, items: renameTargets.map((t) => ({ id: t.id, name: t.nextName })) },
      );
      reportBatch('批量改名', res);
      setRenameOpen(false);
      setSelIds([]);
      void load();
    } catch (err) {
      modal.error({ title: '批量改名失败', content: explainError(err) });
    } finally {
      setBatchBusy(false);
    }
  };

  const columns: ColumnsType<DrillRow> = [
    {
      title: LEVEL_LABEL[level] + '名称',
      key: 'name',
      width: 240,
      fixed: 'left',
      render: (_, r) => (
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 13,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              ...(level !== 'creative'
                ? { cursor: 'pointer', color: '#534AB7', fontWeight: 500 }
                : {}),
            }}
            title={level !== 'creative' ? '点击查看下级' : (r.item.name ?? undefined)}
            onClick={() => level !== 'creative' && drillInto(r.item)}
          >
            {r.item.name ?? <span style={{ color: '#888780' }}>未命名</span>}
          </div>
          <div style={{ fontSize: 11, color: '#888780', fontFamily: 'ui-monospace, Consolas, monospace' }}>
            {r.item.id}
          </div>
        </div>
      ),
    },
    {
      title: '投放状态',
      key: 'putStatus',
      width: 130,
      render: (_, r) => {
        const deleted = r.item.putStatus === 3;
        return (
          <Space size={6}>
            <Switch
              size="small"
              checked={r.item.putStatus === 1}
              disabled={deleted || readOnly || opLoading}
              onChange={(checked) => void setStatus(r.item, checked ? 'RUN' : 'PAUSE')}
            />
            <span style={{ fontSize: 12, color: deleted ? '#A32D2D' : undefined }}>
              {r.item.putStatusText}
            </span>
          </Space>
        );
      },
    },
    {
      title: '消耗(元)',
      key: 'charge',
      width: 96,
      align: 'right',
      sorter: (a, b) => a.charge - b.charge,
      defaultSortOrder: 'descend',
      render: (_, r) => <b>{fmtMoney(r.charge)}</b>,
    },
    {
      title: '展示数',
      key: 'show',
      width: 92,
      align: 'right',
      sorter: (a, b) => a.show - b.show,
      render: (_, r) => fmtInt(r.show),
    },
    {
      title: '点击率',
      key: 'clickRatio',
      width: 84,
      align: 'right',
      sorter: (a, b) => a.clickRatio - b.clickRatio,
      render: (_, r) => fmtPct(r.clickRatio),
    },
    {
      title: '转化数',
      key: 'conversionNum',
      width: 84,
      align: 'right',
      sorter: (a, b) => a.conversionNum - b.conversionNum,
      render: (_, r) => (r.conversionNum > 0 ? fmtInt(r.conversionNum) : '—'),
    },
    {
      title: '转化率',
      key: 'conversionRatio',
      width: 84,
      align: 'right',
      sorter: (a, b) => a.conversionRatio - b.conversionRatio,
      render: (_, r) => fmtPct(r.conversionRatio),
    },
    {
      title: '激活数',
      key: 'activation',
      width: 80,
      align: 'right',
      sorter: (a, b) => a.activation - b.activation,
      render: (_, r) => (r.activation > 0 ? fmtInt(r.activation) : '—'),
    },
    {
      title: '激活成本(元)',
      key: 'activationCost',
      width: 104,
      align: 'right',
      sorter: (a, b) => a.activationCost - b.activationCost,
      render: (_, r) => (r.activationCost > 0 ? fmtMoney(r.activationCost) : '—'),
    },
    ...(level === 'creative'
      ? []
      : [
          {
            title: '日预算(元)',
            key: 'dayBudget',
            width: 110,
            align: 'right' as const,
            render: (_: unknown, r: DrillRow) => {
              const unlimited = r.item.dayBudgetYuan === 0;
              const text = unlimited ? '不限' : fmtMoney(r.item.dayBudgetYuan);
              if (readOnly) return <span style={{ fontSize: 12 }}>{text}</span>;
              return (
                <a style={{ fontSize: 12 }} onClick={() => setBudgetEdit({ item: r.item, isCampaign: level === 'campaign' })} title="点击修改预算">
                  {text}
                </a>
              );
            },
          },
        ]),
    ...(level === 'unit'
      ? [
          {
            title: '出价(元)',
            key: 'bid',
            width: 100,
            align: 'right' as const,
            render: (_: unknown, r: DrillRow) => (
              <Space size={4}>
                {readOnly ? (
                  <span style={{ fontSize: 12 }}>{fmtMoney(r.item.bidYuan)}</span>
                ) : (
                  <a style={{ fontSize: 12 }} onClick={() => setBidEdit(r.item)} title="点击修改出价">
                    {fmtMoney(r.item.bidYuan)}
                  </a>
                )}
                {r.item.bidType != null && (
                  <Tag style={{ fontSize: 10, lineHeight: '16px', marginRight: 0 }}>{BID_TYPE_TEXT[r.item.bidType] ?? r.item.bidType}</Tag>
                )}
              </Space>
            ),
          },
          {
            title: '投放时段',
            key: 'schedule',
            width: 96,
            render: (_: unknown, r: DrillRow) => {
              const grid = parseSchedule(r.item.scheduleTime);
              const onHours = grid.filter(Boolean).length;
              const all = onHours === 168;
              if (readOnly) return <span style={{ fontSize: 12 }}>{all ? '全时段' : `${onHours} 小时`}</span>;
              return (
                <a style={{ fontSize: 12 }} onClick={() => setScheduleEdit(r.item)} title="点击修改投放时段">
                  {all ? '全时段' : `${onHours} 小时`}
                </a>
              );
            },
          },
        ]
      : []),
    {
      title: '操作',
      key: 'ops',
      width: 170,
      fixed: 'right',
      render: (_, r) => {
        if (readOnly) return <Tag style={{ fontSize: 11 }}>代投只读</Tag>;
        const deleted = r.item.putStatus === 3;
        return (
          <Space size={4}>
            {level !== 'creative' && (
              <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} onClick={() => drillInto(r.item)}>
                查看下级
              </Button>
            )}
            {!deleted && (
              <Button
                size="small"
                type="link"
                danger
                style={{ padding: 0, fontSize: 12 }}
                disabled={opLoading}
                onClick={() => void setStatus(r.item, 'DELETE')}
              >
                删除
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const breadcrumb = (
    <Space size={4} wrap style={{ marginBottom: 10 }}>
      <a onClick={() => { setLevel('campaign'); setCampaign(null); setUnit(null); }} style={{ fontSize: 13 }}>
        {accountName ?? advertiserId}
      </a>
      {level !== 'campaign' && campaign && (
        <>
          <Typography.Text type="secondary">/</Typography.Text>
          <a
            onClick={() => {
              setLevel('unit');
              setUnit(null);
            }}
            style={{ fontSize: 13 }}
          >
            {campaign.name ?? campaign.id}
          </a>
        </>
      )}
      {level === 'creative' && unit && (
        <>
          <Typography.Text type="secondary">/</Typography.Text>
          <Typography.Text style={{ fontSize: 13 }}>{unit.name ?? unit.id}</Typography.Text>
        </>
      )}
    </Space>
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={1180}
      title={
        <Space size={8}>
          <span>{accountName ?? advertiserId}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
            投放明细 {drillStart} ~ {drillEnd}
            {rangeClamped && '（层级明细仅支持近 7 天，已自动裁剪）'}
          </Typography.Text>
        </Space>
      }
      destroyOnClose
    >
      {breadcrumb}
      <Space style={{ marginBottom: 10 }}>
        <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
        {readOnly && (
          <Tooltip title="代投白名单账户仅可查看数据，不能调整">
            <Tag color="orange">代投只读</Tag>
          </Tooltip>
        )}
      </Space>

      {/* 多选后的批量操作条：平台能批量做的都放这里（状态批量、出价/预算/改名逐条下发） */}
      {selIds.length > 0 && !readOnly && (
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
          <Typography.Text style={{ fontSize: 12 }}>
            已选 {selIds.length} 个{LEVEL_LABEL[level]}
          </Typography.Text>
          <Button size="small" loading={batchBusy} onClick={() => void doBatchStatus('RUN')}>
            批量开启
          </Button>
          <Button size="small" loading={batchBusy} onClick={() => void doBatchStatus('PAUSE')}>
            批量暂停
          </Button>
          {level !== 'creative' && (
            <Button
              size="small"
              type="primary"
              onClick={() => {
                setBatchMode('percent');
                setBatchValue(10);
                setBatchKind('budget');
              }}
            >
              批量改预算
            </Button>
          )}
          {level === 'unit' && (
            <Button
              size="small"
              type="primary"
              onClick={() => {
                setBatchMode('percent');
                setBatchValue(10);
                setBatchKind('bid');
              }}
            >
              批量改出价
            </Button>
          )}
          <Button
            size="small"
            onClick={() => {
              setRenameMode('suffix');
              setRenameA('');
              setRenameB('');
              setRenameOpen(true);
            }}
          >
            批量改名
          </Button>
          <Button size="small" danger loading={batchBusy} onClick={() => void doBatchStatus('DELETE')}>
            批量删除
          </Button>
          <Button size="small" type="text" onClick={() => setSelIds([])}>
            清空选择
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            出价/预算/改名平台没有批量接口，逐条下发并逐条回报
          </Typography.Text>
        </div>
      )}

      <Table<DrillRow>
        rowKey={(r) => r.item.id}
        size="small"
        columns={columns}
        dataSource={rows}
        loading={loading}
        rowSelection={{
          selectedRowKeys: selIds,
          onChange: (keys) => setSelIds(keys.map(String)),
          preserveSelectedRowKeys: true,
          columnWidth: 36,
          // 已删除的行、代投只读账户不可勾选
          getCheckboxProps: (r) => ({ disabled: readOnly || r.item.putStatus === 3 }),
        }}
        locale={{
          emptyText:
            level === 'creative'
              ? '没有自定义创意（全自动投放 UAX 账户的创意由系统自动生成，不在自定义创意列表中）'
              : '暂无数据',
        }}
        pagination={{ pageSize: 50, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
        scroll={{ x: 1400 }}
      />

      {budgetEdit && (
        <NumberEditModal
          open
          title={`修改${LEVEL_LABEL[level]}日预算 —— ${budgetEdit.item.name ?? budgetEdit.item.id}`}
          label="单日预算"
          min={budgetEdit.isCampaign ? 500 : 100}
          initialValue={budgetEdit.item.dayBudgetYuan}
          saving={opLoading}
          note={
            budgetEdit.isCampaign
              ? '计划预算不低于 500 元；0 = 不限。平台要求不得低于「当日花费 120% 与原预算的较小者」且不低于组出价，否则会被平台拒绝。'
              : '组预算不低于 100 元；0 = 不限。平台要求不得低于当日花费的 120%，且不能低于组出价。'
          }
          onCancel={() => setBudgetEdit(null)}
          onSave={(v) => void saveBudget(v)}
        />
      )}

      {bidEdit && (
        <NumberEditModal
          open
          title={`修改出价 —— ${bidEdit.name ?? bidEdit.id}`}
          label="目标出价"
          min={1}
          initialValue={bidEdit.bidYuan}
          saving={opLoading}
          note="OCPC/OCPM 行为出价不低于 1 元、激活出价不低于 5 元；CPC 不低于 0.2 元。低于平台下限会被拒绝。"
          onCancel={() => setBidEdit(null)}
          onSave={(v) => void saveBid(v)}
        />
      )}

      {scheduleEdit && (
        <ScheduleEditorModal
          open
          unit={scheduleEdit}
          saving={opLoading}
          onCancel={() => setScheduleEdit(null)}
          onSave={(s) => void saveSchedule(s)}
        />
      )}

      {batchKind && (
        <BatchNumberModal
          open
          title={`批量改${batchKind === 'bid' ? '出价' : '预算'} —— 已选 ${selIds.length} 个${LEVEL_LABEL[level]}`}
          unitLabel={batchKind === 'bid' ? '出价' : '日预算'}
          mode={batchMode}
          value={batchValue}
          preview={batchPreview}
          saving={batchBusy}
          note={
            batchKind === 'bid'
              ? '组出价下限：CPC 0.2 元、OCPC/OCPM 行为 1 元、激活 5 元；不得高于组预算。逐条下发，个别失败会列出来。'
              : level === 'campaign'
                ? '计划预算下限 500 元（0 = 不限），且不得低于「当日花费 120% 与改前预算的较小者」、不得低于组出价。'
                : '组预算下限 100 元（0 = 不限），且不得低于当日花费的 120%、不得低于组出价。'
          }
          extra={
            batchTargets.some((t) => t.skip) ? (
              <Typography.Text type="warning" style={{ fontSize: 11 }}>
                {batchTargets.filter((t) => t.skip).length} 条当前为「不限/未设出价」，不参与比例调整，将被跳过
              </Typography.Text>
            ) : null
          }
          onModeChange={(m) => {
            setBatchMode(m);
            setBatchValue(m === 'percent' ? 10 : 0);
          }}
          onValueChange={setBatchValue}
          onCancel={() => setBatchKind(null)}
          onConfirm={() => void submitBatchNumber()}
        />
      )}

      <BatchRenameModal
        open={renameOpen}
        levelLabel={LEVEL_LABEL[level]}
        count={selIds.length}
        mode={renameMode}
        textA={renameA}
        textB={renameB}
        preview={renameTargets.slice(0, 3).map((t) => `${t.oldName || '(未命名)'} → ${t.nextName}`)}
        saving={batchBusy}
        onModeChange={setRenameMode}
        onTextAChange={setRenameA}
        onTextBChange={setRenameB}
        onCancel={() => setRenameOpen(false)}
        onConfirm={() => void submitBatchRename()}
      />
    </Drawer>
  );
}
