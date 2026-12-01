import { PauseCircleOutlined, SettingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Form,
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
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { api, explainError } from '../../api/client';

/* --------------------------------------------------------------------------
 * 一键优化：按规则把「空耗 / 成本过高」的计划、组（可选创意）一次性暂停
 *
 * 与「批量暂停」的区别：那个是你自己勾，这个是先把候选按报表算出来，
 * 你看清单确认后再关。规则落盘在服务端（<DATA_DIR>/optimize-rules.json），
 * 换浏览器/换设备不用重配。
 * ------------------------------------------------------------------------ */

export type OptimizeLevel = 'campaign' | 'unit' | 'creative';
/** 投放目标：激活 / 注册 / 付费（对应平台 ocpx_action_type 180 / 396 / 190） */
export type OptimizeTarget = 'activation' | 'register' | 'pay';

export interface TargetRule {
  enabled: boolean;
  wasteChargeYuan: number;
  highCostChargeYuan: number;
  minConv: number;
  maxCostYuan: number;
}

export interface OptimizeRules {
  levels: { campaign: boolean; unit: boolean; creative: boolean };
  days: 1 | 3 | 7;
  /** 每个投放目标一套关闭条件 */
  targets: Record<OptimizeTarget, TargetRule>;
  onlyRunning: boolean;
  respectExempt: boolean;
}

interface OptimizeCandidate {
  advertiserId: string;
  accountName: string | null;
  level: OptimizeLevel;
  id: string;
  name: string | null;
  campaignId: string | null;
  campaignName: string | null;
  unitId: string | null;
  putStatus: number;
  target: OptimizeTarget | 'other';
  targetLabel: string;
  /** 实际考核口径（自身目标未启用时回退） */
  judge: OptimizeTarget;
  judgeLabel: string;
  charge: number;
  conv: number;
  cost: number;
  reason: 'waste' | 'highCost';
  reasonText: string;
}

interface PreviewResult {
  rules: OptimizeRules;
  startDate: string;
  endDate: string;
  candidates: OptimizeCandidate[];
  scanned: Record<OptimizeLevel, number>;
  skippedReadOnly: number;
  skippedByTarget: Record<OptimizeTarget | 'other', number>;
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  tookMs: number;
}

interface EmergencyCampaign {
  advertiserId: string;
  accountName: string | null;
  campaignId: string;
  campaignName: string | null;
  exempt: boolean;
}

interface EmergencyPreview {
  rows: EmergencyCampaign[];
  skippedReadOnly: number;
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  tookMs: number;
}

const LEVEL_LABEL: Record<OptimizeLevel, string> = {
  campaign: '计划',
  unit: '广告组',
  creative: '创意',
};

const LEVEL_COLOR: Record<OptimizeLevel, string> = {
  campaign: 'geekblue',
  unit: 'cyan',
  creative: 'purple',
};

const keyOf = (c: OptimizeCandidate) => `${c.advertiserId}-${c.level}-${c.id}`;

const TARGET_LABEL: Record<OptimizeTarget, string> = {
  activation: '激活',
  register: '注册',
  pay: '付费',
};

const TARGET_COLOR: Record<OptimizeTarget | 'other', string> = {
  activation: 'blue',
  register: 'cyan',
  pay: 'gold',
  other: 'default',
};

const TARGETS: OptimizeTarget[] = ['activation', 'register', 'pay'];

const DAYS_LABEL: Record<number, string> = { 1: '今天', 3: '近 3 天', 7: '近 7 天' };

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.9 }}>
      <span style={{ flex: '0 0 70px', color: '#8c8c8c' }}>{label}</span>
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
    </div>
  );
}

const money = (v: number) => `¥${v.toFixed(2)}`;

interface Props {
  /** 扫描范围（账户勾选优先，未勾则用当前筛选后的全部账户） */
  advertiserIds: string[];
  scopeHint: string;
  /** 执行成功后通知外部刷新看板 */
  onDone: () => void;
}

export function OptimizeButtons({ advertiserIds, scopeHint, onDone }: Props) {
  const { message, modal } = App.useApp();

  const [rules, setRules] = useState<OptimizeRules | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [form] = Form.useForm<OptimizeRules>();

  /* ---- 一键紧急暂停：扫清单 → 第一次确认（清单）→ 第二次确认（键入「暂停」）→ 下发 ---- */
  const [emgScanning, setEmgScanning] = useState(false);
  const [emgListOpen, setEmgListOpen] = useState(false);
  const [emgConfirmOpen, setEmgConfirmOpen] = useState(false);
  const [emgData, setEmgData] = useState<EmergencyPreview | null>(null);
  const [emgChecked, setEmgChecked] = useState<string[]>([]);
  const [emgApplying, setEmgApplying] = useState(false);

  /* 规则懒加载：首次点按钮时才取，避免进页面就多一个请求 */
  const ensureRules = useCallback(async (): Promise<OptimizeRules | null> => {
    if (rules) return rules;
    try {
      const r = await api.get<OptimizeRules>('/api/optimize/rules');
      setRules(r);
      return r;
    } catch (err) {
      message.error(explainError(err));
      return null;
    }
  }, [rules, message]);

  const openConfig = async () => {
    const r = await ensureRules();
    if (!r) return;
    setConfigOpen(true);
  };

  const runPreview = useCallback(
    async (useRules?: OptimizeRules) => {
      setLoading(true);
      try {
        const r = await api.post<PreviewResult>('/api/optimize/preview', {
          advertiserIds,
          rules: useRules,
        });
        setPreview(r);
        setRules(r.rules);
        setSelected(r.candidates.map(keyOf));
        setPreviewOpen(true);
      } catch (err) {
        message.error(explainError(err));
      } finally {
        setLoading(false);
      }
    },
    [advertiserIds, message],
  );

  const onClickOptimize = async () => {
    const r = await ensureRules();
    if (!r) return;
    // 先出确认弹窗，别一点就开始扫（扫描要打十几个账户的接口，容易误会成已经在动账户了）
    setConfirmOpen(true);
  };

  /** 确认弹窗里点「开始扫描」才真正预览 */
  const startPreview = async () => {
    setConfirmOpen(false);
    await runPreview();
  };

  const saveConfig = async (thenPreview: boolean) => {
    let values: OptimizeRules;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (!TARGETS.some((t) => values.targets?.[t]?.enabled)) {
      message.warning('至少启用一个投放目标（激活 / 注册 / 付费），否则没有可优化的对象');
      return;
    }
    setSaving(true);
    try {
      const saved = await api.post<OptimizeRules>('/api/optimize/rules', values);
      setRules(saved);
      setConfigOpen(false);
      message.success('优化条件已保存');
      if (thenPreview) await runPreview(saved);
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setSaving(false);
    }
  };

  const apply = async () => {
    if (!preview) return;
    const picked = preview.candidates.filter((c) => selected.includes(keyOf(c)));
    if (!picked.length) {
      message.info('没有勾选任何条目');
      return;
    }
    setApplying(true);
    try {
      const r = await api.post<{
        requested: number;
        paused: number;
        results: Array<{ advertiserId: string; level: OptimizeLevel; id: string; ok: boolean; message?: string }>;
      }>('/api/optimize/apply', {
        items: picked.map((c) => ({ advertiserId: c.advertiserId, level: c.level, id: c.id })),
      });
      const fails = r.results.filter((x) => !x.ok);
      if (fails.length === 0) {
        message.success(`已暂停 ${r.paused} 个${r.paused === picked.length ? '' : '（部分）'}条目`);
      } else {
        modal.warning({
          title: `已暂停 ${r.paused} 个，${fails.length} 个失败`,
          width: 560,
          content: (
            <div style={{ maxHeight: 260, overflow: 'auto', fontSize: 13, lineHeight: 1.7 }}>
              {fails.slice(0, 20).map((f) => (
                <div key={`${f.advertiserId}-${f.level}-${f.id}`}>
                  {f.advertiserId} · {LEVEL_LABEL[f.level]} {f.id}：{f.message ?? '失败'}
                </div>
              ))}
              {fails.length > 20 && <div>… 等共 {fails.length} 个</div>}
            </div>
          ),
        });
      }
      setPreviewOpen(false);
      setPreview(null);
      onDone();
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setApplying(false);
    }
  };

  /* ---------------- 一键紧急暂停（计划层） ---------------- */

  const emgKey = (c: EmergencyCampaign) => `${c.advertiserId}-${c.campaignId}`;

  /** 第 0 步：只读扫出范围内所有在投计划 */
  const scanEmergency = async () => {
    if (!advertiserIds.length) {
      message.warning('当前范围没有可扫描的账户');
      return;
    }
    setEmgScanning(true);
    try {
      const r = await api.post<EmergencyPreview>('/api/optimize/emergency-preview', { advertiserIds });
      setEmgData(r);
      setEmgChecked(r.rows.map(emgKey));
      setEmgListOpen(true);
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setEmgScanning(false);
    }
  };

  const emgPicked = (emgData?.rows ?? []).filter((c) => emgChecked.includes(emgKey(c)));

  /** 第二次确认通过后真正下发（计划层级暂停） */
  const applyEmergency = async () => {
    if (!emgPicked.length) return;
    setEmgApplying(true);
    try {
      const r = await api.post<{
        requested: number;
        paused: number;
        results: Array<{ advertiserId: string; level: OptimizeLevel; id: string; ok: boolean; message?: string }>;
      }>('/api/optimize/apply', {
        items: emgPicked.map((c) => ({ advertiserId: c.advertiserId, level: 'campaign' as const, id: c.campaignId })),
      });
      const nameOf = new Map(emgPicked.map((c) => [`${c.advertiserId}-${c.campaignId}`, c]));
      const fails = r.results.filter((x) => !x.ok);
      setEmgConfirmOpen(false);
      setEmgListOpen(false);
      if (fails.length === 0) {
        message.success(`已暂停 ${r.paused} 个计划`);
      } else {
        modal.warning({
          title: `已暂停 ${r.paused} 个，${fails.length} 个失败`,
          width: 560,
          content: (
            <div style={{ maxHeight: 260, overflow: 'auto', fontSize: 13, lineHeight: 1.7 }}>
              {fails.slice(0, 20).map((f) => {
                const c = nameOf.get(`${f.advertiserId}-${f.id}`);
                return (
                  <div key={`${f.advertiserId}-${f.id}`}>
                    {c?.accountName ?? f.advertiserId} · {c?.campaignName ?? f.id}：{f.message ?? '失败'}
                  </div>
                );
              })}
              {fails.length > 20 && <div>… 等共 {fails.length} 个</div>}
            </div>
          ),
        });
      }
      onDone();
    } catch (err) {
      message.error(explainError(err));
    } finally {
      setEmgApplying(false);
    }
  };

  const columns: ColumnsType<OptimizeCandidate> = useMemo(
    () => [
      {
        title: '层级',
        dataIndex: 'level',
        width: 78,
        render: (lv: OptimizeLevel) => (
          <Tag color={LEVEL_COLOR[lv]} style={{ marginInlineEnd: 0 }}>
            {LEVEL_LABEL[lv]}
          </Tag>
        ),
      },
      {
        title: '账户',
        dataIndex: 'advertiserId',
        width: 168,
        render: (_: string, r) => (
          <div style={{ lineHeight: 1.35 }}>
            <div>{r.accountName ?? r.advertiserId}</div>
            <div style={{ fontSize: 11, color: '#8c8c8c' }}>{r.advertiserId}</div>
          </div>
        ),
      },
      {
        title: '名称',
        dataIndex: 'name',
        ellipsis: true,
        render: (v: string | null, r) => (
          <div style={{ lineHeight: 1.35 }}>
            <div>{v ?? '(未命名)'}</div>
            {r.level !== 'campaign' && r.campaignName && (
              <div style={{ fontSize: 11, color: '#8c8c8c' }}>计划：{r.campaignName}</div>
            )}
          </div>
        ),
      },
      {
        title: '投放目标',
        dataIndex: 'targetLabel',
        width: 108,
        render: (v: string, r) => (
          <div style={{ lineHeight: 1.35 }}>
            <Tag color={TARGET_COLOR[r.target] ?? 'default'} style={{ marginInlineEnd: 0 }}>
              {v}
            </Tag>
            {r.judge !== r.target && (
              <div style={{ fontSize: 11, color: '#8c8c8c' }}>按{r.judgeLabel}考核</div>
            )}
          </div>
        ),
      },
      {
        title: '消耗',
        dataIndex: 'charge',
        width: 96,
        align: 'right',
        render: (v: number) => money(v),
        sorter: (a, b) => a.charge - b.charge,
      },
      {
        title: '转化',
        dataIndex: 'conv',
        width: 110,
        align: 'right',
        render: (v: number, r) => (
          <Space size={2}>
            <span style={{ color: '#8c8c8c', fontSize: 11 }}>{r.judgeLabel}</span>
            {r.conv === 0 ? <span style={{ color: '#cf1322' }}>0</span> : v}
            {r.conv > 0 && r.conv < 3 && (
              <Tooltip title="样本很少，建议再看一天，或把「转化数 ≥」调高">
                <Tag style={{ marginInlineEnd: 0 }}>样本少</Tag>
              </Tooltip>
            )}
          </Space>
        ),
      },
      {
        title: '成本',
        dataIndex: 'cost',
        width: 92,
        align: 'right',
        render: (v: number, r) => (r.conv > 0 ? money(v) : '—'),
      },
      {
        title: '命中原因',
        dataIndex: 'reasonText',
        width: 300,
        render: (v: string, r) => (
          <Space size={4}>
            <Tag color={r.reason === 'waste' ? 'orange' : 'red'} style={{ marginInlineEnd: 0 }}>
              {r.reason === 'waste' ? '空耗' : '成本过高'}
            </Tag>
            <span style={{ fontSize: 12 }}>{v}</span>
          </Space>
        ),
      },
    ],
    [],
  );

  const grouped = useMemo(() => {
    const c = preview?.candidates ?? [];
    const byLevel = (lv: OptimizeLevel) => c.filter((x) => x.level === lv).length;
    return {
      campaign: byLevel('campaign'),
      unit: byLevel('unit'),
      creative: byLevel('creative'),
    };
  }, [preview]);

  const emgColumns: ColumnsType<EmergencyCampaign> = useMemo(
    () => [
      {
        title: '账户',
        dataIndex: 'advertiserId',
        width: 180,
        render: (_: string, r) => (
          <div style={{ lineHeight: 1.35 }}>
            <div>{r.accountName ?? r.advertiserId}</div>
            <div style={{ fontSize: 11, color: '#8c8c8c' }}>{r.advertiserId}</div>
          </div>
        ),
      },
      {
        title: '计划',
        dataIndex: 'campaignName',
        ellipsis: true,
        render: (v: string | null, r) => (
          <div style={{ lineHeight: 1.35 }}>
            <div>{v ?? '(未命名计划)'}</div>
            <div style={{ fontSize: 11, color: '#8c8c8c' }}>{r.campaignId}</div>
          </div>
        ),
      },
      {
        title: '标记',
        key: 'flag',
        width: 110,
        render: (_, r) =>
          r.exempt ? (
            <Tooltip title="巡检豁免清单里的计划（你特意暂停、不让每小时巡检自动重开的那批）。紧急暂停不认这个清单，勾了照样会停">
              <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                巡检豁免
              </Tag>
            </Tooltip>
          ) : (
            <span style={{ color: '#8c8c8c', fontSize: 12 }}>—</span>
          ),
      },
    ],
    [],
  );

  return (
    <>
      <Space size={6}>
        <Tooltip title="按「空耗 / 成本过高」规则扫描在投的计划、组、创意；点击后先确认范围，只出清单，不直接动账户">
          <Button
            size="small"
            type="primary"
            ghost
            icon={<ThunderboltOutlined />}
            loading={loading}
            onClick={() => void onClickOptimize()}
          >
            一键优化
          </Button>
        </Tooltip>
        <Tooltip title="把当前范围内所有「投放中」的计划立刻停投（计划层级暂停，其下组/创意一起停）。需要确认两次才执行">
          <Button
            size="small"
            danger
            icon={<PauseCircleOutlined />}
            loading={emgScanning}
            onClick={() => void scanEmergency()}
          >
            一键紧急暂停
          </Button>
        </Tooltip>
        <Tooltip title="优化条件配置（空耗阈值 / 成本上限 / 层级 / 数据区间）">
          <Button size="small" icon={<SettingOutlined />} onClick={() => void openConfig()} />
        </Tooltip>
      </Space>

      {/* ---------------- 紧急暂停 · 第 1 步：清单确认 ---------------- */}
      <Modal
        open={emgListOpen}
        title="一键紧急暂停 · 第 1 步 / 共 2 步：确认要停的计划"
        width={820}
        onCancel={() => setEmgListOpen(false)}
        footer={
          <Space>
            <span style={{ fontSize: 12, color: '#8c8c8c' }}>
              已选 {emgChecked.length} / {emgData?.rows.length ?? 0} 个计划
            </span>
            <Button onClick={() => setEmgListOpen(false)}>取消</Button>
            <Button
              danger
              type="primary"
              disabled={emgPicked.length === 0}
              onClick={() => setEmgConfirmOpen(true)}
            >
              下一步（{emgPicked.length}）→
            </Button>
          </Space>
        }
      >
        {emgData && (
          <>
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 10 }}
              message={`即将暂停 ${emgPicked.length} 个正在投放的计划`}
              description={
                <span style={{ fontSize: 12 }}>
                  按<b>计划层级</b>暂停：计划一停，其下所有广告组和创意同时停投，立即断量。
                  这是计划列表口径（不看消耗、不看优化规则），代投只读账户已跳过。
                </span>
              }
            />

            <Space size={6} wrap style={{ marginBottom: 8 }}>
              <Tag>扫描范围 {advertiserIds.length} 个账户</Tag>
              <Tag color={emgData.rows.length ? 'red' : 'green'}>在投计划 {emgData.rows.length}</Tag>
              {emgData.rows.some((r) => r.exempt) && (
                <Tag color="orange">其中巡检豁免 {emgData.rows.filter((r) => r.exempt).length}</Tag>
              )}
              {emgData.skippedReadOnly > 0 && <Tag color="orange">跳过只读账户 {emgData.skippedReadOnly}</Tag>}
              <span style={{ fontSize: 12, color: '#8c8c8c' }}>耗时 {(emgData.tookMs / 1000).toFixed(1)}s</span>
            </Space>

            {emgData.failures.length > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 8 }}
                message={`${emgData.failures.length} 个账户没扫成功（这些账户的计划不在清单里，可能仍在投放）`}
                description={
                  <span style={{ fontSize: 12 }}>
                    {emgData.failures
                      .slice(0, 4)
                      .map((f) => `${f.accountName ?? f.advertiserId}：${f.message}`)
                      .join('；')}
                    {emgData.failures.length > 4 ? ' …' : ''}
                  </span>
                }
              />
            )}

            {emgData.rows.length === 0 ? (
              <Alert type="success" showIcon message="当前范围内没有正在投放的计划（可能已经全部停投）" />
            ) : (
              <Table<EmergencyCampaign>
                rowKey={emgKey}
                size="small"
                columns={emgColumns}
                dataSource={emgData.rows}
                pagination={emgData.rows.length > 10 ? { pageSize: 10, size: 'small' } : false}
                scroll={{ y: 320 }}
                rowSelection={{
                  selectedRowKeys: emgChecked,
                  onChange: (keys) => setEmgChecked(keys as string[]),
                  preserveSelectedRowKeys: true,
                }}
                footer={() => (
                  <Space size={8} style={{ fontSize: 12 }}>
                    <Typography.Link onClick={() => setEmgChecked(emgData.rows.map(emgKey))}>全选</Typography.Link>
                    <Typography.Link onClick={() => setEmgChecked([])}>清空</Typography.Link>
                    <span style={{ color: '#8c8c8c' }}>默认全选；取消勾选即保留该计划继续投放。</span>
                  </Space>
                )}
              />
            )}
          </>
        )}
      </Modal>

      {/* ---------------- 紧急暂停 · 第 2 步：再确认一次 ---------------- */}
      <Modal
        open={emgConfirmOpen}
        title="一键紧急暂停 · 第 2 步 / 共 2 步：二次确认"
        width={520}
        onCancel={() => setEmgConfirmOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setEmgConfirmOpen(false)}>返回上一步</Button>
            <Button danger type="primary" loading={emgApplying} onClick={() => void applyEmergency()}>
              确认暂停 {emgPicked.length} 个计划
            </Button>
          </Space>
        }
      >
        <Alert
          type="error"
          showIcon
          message={`将立即暂停 ${emgPicked.length} 个计划，影响 ${new Set(emgPicked.map((c) => c.advertiserId)).size} 个账户`}
          description={
            <span style={{ fontSize: 12 }}>
              计划层级暂停，其下广告组与创意同时停投，正在跑的曝光/点击会马上断掉。
              暂停不删除，随时可在看板或平台重新开启。
            </span>
          }
        />
        <div style={{ marginTop: 12, fontSize: 13, color: '#8c8c8c' }}>将暂停：</div>
        <div style={{ marginTop: 4, maxHeight: 150, overflow: 'auto', fontSize: 13, lineHeight: 1.7 }}>
          {emgPicked.slice(0, 12).map((c) => (
            <div key={emgKey(c)}>
              {c.accountName ?? c.advertiserId} · {c.campaignName ?? c.campaignId}
            </div>
          ))}
          {emgPicked.length > 12 && <div style={{ color: '#8c8c8c' }}>… 等共 {emgPicked.length} 个</div>}
        </div>
      </Modal>

      {/* ---------------- 点击后先确认，再扫描 ---------------- */}
      <Modal
        open={confirmOpen}
        title="一键优化 · 确认扫描范围"
        width={560}
        onCancel={() => setConfirmOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setConfirmOpen(false)}>取消</Button>
            <Button
              onClick={() => {
                setConfirmOpen(false);
                void openConfig();
              }}
            >
              先改条件
            </Button>
            <Button type="primary" loading={loading} onClick={() => void startPreview()}>
              开始扫描
            </Button>
          </Space>
        }
      >
        {rules && (
          <div style={{ marginTop: 4 }}>
            <Line label="扫描范围">
              {scopeHint}
              {advertiserIds.length > 8 && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  ，耗时约 {Math.max(2, Math.round(advertiserIds.length * 0.5))} 秒
                </Typography.Text>
              )}
            </Line>
            <Line label="数据区间">{DAYS_LABEL[rules.days] ?? `近 ${rules.days} 天`}</Line>
            <Line label="优化层级">
              {(['campaign', 'unit', 'creative'] as const)
                .filter((k) => rules.levels[k])
                .map((k) => LEVEL_LABEL[k])
                .join(' / ') || <span style={{ color: '#cf1322' }}>未选择</span>}
            </Line>
            <Line label="考核规则">
              <div>
                {TARGETS.filter((t) => rules.targets[t].enabled).map((t) => {
                  const r = rules.targets[t];
                  return (
                    <div key={t}>
                      <Tag color={TARGET_COLOR[t]} style={{ marginInlineEnd: 6 }}>
                        {TARGET_LABEL[t]}
                      </Tag>
                      空耗 ≥ {r.wasteChargeYuan} 元且{TARGET_LABEL[t]} 0 ｜ 成本过高 ≥ {r.highCostChargeYuan} 元 且{' '}
                      {TARGET_LABEL[t]} ≥ {r.minConv} 个 且 成本 ≥ {r.maxCostYuan} 元
                    </div>
                  );
                })}
                {TARGETS.every((t) => !rules.targets[t].enabled) && (
                  <span style={{ color: '#cf1322' }}>没有启用任何考核目标，扫描不会有结果</span>
                )}
                <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                  扫描覆盖全部账户；计划按自己投放目标的那套阈值判，未启用时按上面已启用口径（激活 &gt; 注册 &gt; 付费）判。
                </div>
              </div>
            </Line>
            <Line label="保护">
              {[rules.onlyRunning ? '只处理投放中的' : null, rules.respectExempt ? '跳过巡检豁免' : null]
                .filter(Boolean)
                .join(' · ') || '无'}
            </Line>

            <Alert
              style={{ marginTop: 14 }}
              type="warning"
              showIcon
              message="这一步只做只读扫描，不会暂停任何东西"
              description={
                <span style={{ fontSize: 12 }}>
                  扫完会列出命中的计划/组/创意清单，你在清单里勾选并再次确认「暂停选中」后才真正下发；
                  扫描本身不改任何账户。
                </span>
              }
            />
          </div>
        )}
      </Modal>

      {/* ---------------- 配置 ---------------- */}
      <Modal
        open={configOpen}
        title="一键优化 · 条件配置"
        width={620}
        onCancel={() => setConfigOpen(false)}
        afterOpenChange={(o) => {
          // 打开后再回填：destroyOnClose 下提前 setFieldsValue 会落在未挂载的表单上
          if (o && rules) form.setFieldsValue(rules);
        }}
        footer={
          <Space>
            <Button onClick={() => setConfigOpen(false)}>取消</Button>
            <Button loading={saving} onClick={() => void saveConfig(false)}>
              仅保存
            </Button>
            <Button type="primary" loading={saving} onClick={() => void saveConfig(true)}>
              保存并预览
            </Button>
          </Space>
        }
        destroyOnClose
      >
        <Form form={form} layout="vertical" size="small" initialValues={rules ?? undefined}>
          <Form.Item label="数据区间" name="days" tooltip="消耗与转化按区间累加；今天 = 实时数据（含当天未结束的部分）">
            <Segmented
              options={[
                { label: '今天', value: 1 },
                { label: '近 3 天', value: 3 },
                { label: '近 7 天', value: 7 },
              ]}
            />
          </Form.Item>

          <Form.Item
            label="考核目标"
            tooltip="这些是考核口径，不是扫描范围：所有账户的所有在投计划都会参与判定。计划按自己投放目标（ocpx_action_type 180/396/190）对应的那套阈值判；该目标没启用时，回退用已启用的口径（激活 > 注册 > 付费）判。"
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {TARGETS.map((t) => (
                <div
                  key={t}
                  style={{
                    border: '1px solid rgba(140,140,140,.18)',
                    borderRadius: 8,
                    padding: '8px 10px',
                  }}
                >
                  <Space size={8} align="baseline" style={{ marginBottom: 6 }}>
                    <Form.Item name={['targets', t, 'enabled']} valuePropName="checked" noStyle>
                      <Switch size="small" />
                    </Form.Item>
                    <Tag color={TARGET_COLOR[t]} style={{ marginInlineEnd: 0 }}>
                      {TARGET_LABEL[t]}目标
                    </Tag>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      空耗：消耗达标且{TARGET_LABEL[t]}数为 0
                    </Typography.Text>
                  </Space>
                  <Space align="baseline" size={6} wrap style={{ fontSize: 13 }}>
                    <span>空耗：消耗 ≥</span>
                    <Form.Item name={['targets', t, 'wasteChargeYuan']} noStyle>
                      <InputNumber min={0} step={10} style={{ width: 92 }} addonAfter="元" disabled={false} />
                    </Form.Item>
                    <span style={{ marginLeft: 10 }}>成本过高：消耗 ≥</span>
                    <Form.Item name={['targets', t, 'highCostChargeYuan']} noStyle>
                      <InputNumber min={0} step={10} style={{ width: 92 }} addonAfter="元" />
                    </Form.Item>
                    <span>且{TARGET_LABEL[t]} ≥</span>
                    <Form.Item name={['targets', t, 'minConv']} noStyle>
                      <InputNumber min={1} step={1} style={{ width: 66 }} addonAfter="个" />
                    </Form.Item>
                    <span>且成本 ≥</span>
                    <Form.Item name={['targets', t, 'maxCostYuan']} noStyle>
                      <InputNumber min={0} step={5} style={{ width: 86 }} addonAfter="元" />
                    </Form.Item>
                  </Space>
                </div>
              ))}
            </div>
          </Form.Item>

          <Form.Item
            label="优化层级"
            name="levels"
            tooltip="计划暂停后其下组/创意自然停投；创意层颗粒度最细但扫描最慢"
            getValueProps={(v?: { campaign?: boolean; unit?: boolean; creative?: boolean }) => ({
              value: v ? (['campaign', 'unit', 'creative'] as const).filter((k) => v[k]) : [],
            })}
            normalize={(arr: string[]) => ({
              campaign: arr.includes('campaign'),
              unit: arr.includes('unit'),
              creative: arr.includes('creative'),
            })}
          >
            <Checkbox.Group
              options={[
                { label: '计划', value: 'campaign' },
                { label: '广告组', value: 'unit' },
                { label: '创意', value: 'creative' },
              ]}
            />
          </Form.Item>

          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            扫描始终覆盖全部账户：只开「激活」= 所有计划（含付费计划）都按激活数/激活成本考核。
            每个计划优先用自己投放目标的那套阈值，没启用时回退到已启用口径；表单/线索等其他目标不参与。
          </Typography.Text>

          <Space direction="vertical" size={6}>
            <Space size={8}>
              <Form.Item name="onlyRunning" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
              <span style={{ fontSize: 13 }}>只处理投放中的（已暂停/已删除/计划已停的不碰）</span>
            </Space>
            <Space size={8}>
              <Form.Item name="respectExempt" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
              <span style={{ fontSize: 13 }}>
                跳过「巡检豁免」清单
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {' '}
                  —— 你特意暂停、不让每小时巡检自动重开的那批计划（.runtime/pause-exempt.json）
                </Typography.Text>
              </span>
            </Space>
          </Space>

          <Alert
            style={{ marginTop: 14 }}
            type="info"
            showIcon
            message="扫描范围"
            description={
              <span style={{ fontSize: 12 }}>
                {scopeHint}。只看得到「投放中」的条目，因此未投放的不会出现在清单里；关闭后可在看板或平台重新开启。
              </span>
            }
          />
        </Form>
      </Modal>

      {/* ---------------- 预览清单 ---------------- */}
      <Modal
        open={previewOpen}
        title="一键优化 · 待暂停清单"
        width={1080}
        onCancel={() => setPreviewOpen(false)}
        footer={
          <Space>
            <span style={{ fontSize: 12, color: '#8c8c8c' }}>
              已勾选 {selected.length} / {preview?.candidates.length ?? 0} 条
            </span>
            <Button onClick={() => setPreviewOpen(false)}>取消</Button>
            <Button
              type="primary"
              danger
              loading={applying}
              disabled={selected.length === 0}
              onClick={() => {
                modal.confirm({
                  title: `确认暂停选中的 ${selected.length} 个条目？`,
                  content: '暂停后立即停止消耗，可在看板或平台重新开启；不会删除任何计划/组/创意。',
                  okText: '确认暂停',
                  okButtonProps: { danger: true },
                  cancelText: '再看看',
                  onOk: () => apply(),
                });
              }}
            >
              暂停选中（{selected.length}）
            </Button>
          </Space>
        }
      >
        {preview && (
          <>
            <Space size={6} wrap style={{ marginBottom: 8 }}>
              <Tag>区间 {preview.startDate} ~ {preview.endDate}</Tag>
              {TARGETS.filter((t) => preview.rules.targets[t].enabled).map((t) => (
                <Tag key={t} color={TARGET_COLOR[t]}>
                  {TARGET_LABEL[t]}目标
                </Tag>
              ))}
              <Tag>扫描 计划 {preview.scanned.campaign} · 组 {preview.scanned.unit} · 创意 {preview.scanned.creative}</Tag>
              <Tag color={preview.candidates.length ? 'red' : 'green'}>命中 {preview.candidates.length}</Tag>
              <Tag>计划 {grouped.campaign} · 组 {grouped.unit} · 创意 {grouped.creative}</Tag>
              {preview.skippedByTarget.other > 0 && (
                <Tooltip title="表单/线索等不属于激活、注册、付费三条线的计划，按设计不参与判定">
                  <Tag color="default">非三目标 {preview.skippedByTarget.other} 条未参与</Tag>
                </Tooltip>
              )}
              {preview.skippedReadOnly > 0 && (
                <Tooltip title="代投白名单账户只读，不参与任何调整">
                  <Tag color="orange">跳过只读账户 {preview.skippedReadOnly}</Tag>
                </Tooltip>
              )}
              <span style={{ fontSize: 12, color: '#8c8c8c' }}>耗时 {(preview.tookMs / 1000).toFixed(1)}s</span>
            </Space>

            {preview.failures.length > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 8 }}
                message={`${preview.failures.length} 个账户没扫成功`}
                description={
                  <span style={{ fontSize: 12 }}>
                    {preview.failures.slice(0, 4).map((f) => `${f.accountName ?? f.advertiserId}：${f.message}`).join('；')}
                    {preview.failures.length > 4 ? ' …' : ''}
                  </span>
                }
              />
            )}

            {preview.candidates.length === 0 ? (
              <Alert
                type="success"
                showIcon
                message="当前规则下没有需要暂停的条目"
                description="可能是消耗还没到阈值，或者命中的已经在之前被暂停了。可以先放宽阈值/调整数据区间再试。"
              />
            ) : (
              <Table<OptimizeCandidate>
                rowKey={keyOf}
                size="small"
                columns={columns}
                dataSource={preview.candidates}
                pagination={false}
                scroll={{ y: 420, x: 940 }}
                rowSelection={{
                  selectedRowKeys: selected,
                  onChange: (keys) => setSelected(keys as string[]),
                  preserveSelectedRowKeys: true,
                }}
                footer={() => (
                  <Space size={8} style={{ fontSize: 12 }}>
                    <Typography.Link onClick={() => setSelected(preview.candidates.map(keyOf))}>全选</Typography.Link>
                    <Typography.Link onClick={() => setSelected([])}>清空</Typography.Link>
                    <span style={{ color: '#8c8c8c' }}>
                      默认全选；取消勾选即保留该条继续投放。暂停为批量接口，逐条回报结果。
                    </span>
                  </Space>
                )}
              />
            )}
          </>
        )}
      </Modal>
    </>
  );
}
