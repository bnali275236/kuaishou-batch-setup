import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { MAX_PAGE_SIZE } from '@wkbd/shared';
import dayjs from 'dayjs';
import * as fs from 'fs';
import * as path from 'path';
import { paths } from '../../common/paths';
import { PrismaService } from '../../prisma/prisma.service';
import { ManageService } from '../manage/manage.service';
import { ReportService } from '../report/report.service';

/* --------------------------------------------------------------------------
 * 一键优化：按「规则」把空耗 / 成本过高的计划、组、创意批量暂停
 *
 * 为什么要放服务端：
 *   1. 判定要用真实报表（消耗/激活/成本），这些数据在服务端才拉得全；
 *   2. 执行要按账户 + 层级分组批量下发状态，逐条回报，不能把部分失败当成功；
 *   3. 规则要落盘（<DATA_DIR>/optimize-rules.json），换浏览器/换设备都一样。
 *
 * ⚠️ 暂停是不可怕但「有代价」的操作（会立刻断掉流量），所以：
 *   - 只有「消耗达标」的条目才进入候选，避免刚建的新计划被误杀；
 *   - 只处理投放中的（暂停/删除的永不动）；
 *   - 计划已暂停时，其下组/创意不再列为候选（停了也没意义）；
 *   - 豁免名单（.runtime/pause-exempt.json）里的计划一律跳过；
 *   - 代投白名单（readOnly）账户跳过；
 *   - 预览先行，人工勾选确认后才真正下发。
 * ------------------------------------------------------------------------ */

export type OptimizeLevel = 'campaign' | 'unit' | 'creative';
export type OptimizeMetric = 'activation' | 'conversion' | 'pay';

export interface OptimizeRules {
  /** 参与扫描的层级（创意默认关：组停了创意自然不投） */
  levels: { campaign: boolean; unit: boolean; creative: boolean };
  /** 数据区间：1 = 今天，3 = 近 3 天，7 = 近 7 天 */
  days: 1 | 3 | 7;
  /** 转化口径：激活 / 转化数 / 付费次数 */
  metric: OptimizeMetric;
  /** 空耗：消耗 ≥ chargeYuan 且 转化数 = 0 */
  waste: { enabled: boolean; chargeYuan: number };
  /** 成本过高：消耗 ≥ chargeYuan 且 转化数 ≥ minConv 且 单体成本 ≥ maxCostYuan */
  highCost: { enabled: boolean; chargeYuan: number; maxCostYuan: number; minConv: number };
  /** 只处理投放中的（强烈建议保持开启） */
  onlyRunning: boolean;
  /** 跳过豁免名单里的计划 */
  respectExempt: boolean;
}

export interface OptimizeCandidate {
  advertiserId: string;
  accountName: string | null;
  level: OptimizeLevel;
  /** 计划 ID / 组 ID / 创意 ID */
  id: string;
  name: string | null;
  campaignId: string | null;
  campaignName: string | null;
  unitId: string | null;
  putStatus: number;
  charge: number;
  conv: number;
  /** 单体成本（conv > 0 才有意义） */
  cost: number;
  reason: 'waste' | 'highCost';
  reasonText: string;
}

export interface OptimizePreview {
  rules: OptimizeRules;
  startDate: string;
  endDate: string;
  metricLabel: string;
  candidates: OptimizeCandidate[];
  /** 扫了多少条在投条目（按层级） */
  scanned: Record<OptimizeLevel, number>;
  /** 因代投只读被跳过的账户数（不算失败） */
  skippedReadOnly: number;
  /** 被跳过的账户（未授权 / 拉取失败） */
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  tookMs: number;
}

export interface OptimizeApplyResult {
  requested: number;
  paused: number;
  results: Array<{ advertiserId: string; level: OptimizeLevel; id: string; ok: boolean; message?: string }>;
}

/** 紧急暂停：扫描出来的「正在投放的计划」 */
export interface EmergencyCampaign {
  advertiserId: string;
  accountName: string | null;
  campaignId: string;
  campaignName: string | null;
  /** 命中巡检豁免名单（紧急暂停不看这个，但要在界面上标出来，避免误杀定时投放） */
  exempt: boolean;
}

export interface EmergencyPreview {
  rows: EmergencyCampaign[];
  /** 代投只读账户被跳过（不参与任何调整） */
  skippedReadOnly: number;
  failures: Array<{ advertiserId: string; accountName: string | null; message: string }>;
  tookMs: number;
}

const METRIC_LABEL: Record<OptimizeMetric, string> = {
  activation: '激活',
  conversion: '转化',
  pay: '付费',
};

export const DEFAULT_OPTIMIZE_RULES: OptimizeRules = {
  levels: { campaign: true, unit: true, creative: false },
  days: 1,
  metric: 'activation',
  waste: { enabled: true, chargeYuan: 30 },
  // 默认偏保守：至少 3 个转化才判「成本过高」，避免把刚起量、样本只有 1~2 个的计划误杀
  highCost: { enabled: true, chargeYuan: 50, maxCostYuan: 30, minConv: 3 },
  onlyRunning: true,
  respectExempt: true,
};

/** 规则归一化：前端传来的脏值（字符串、负数、缺字段）统一兜成合法值 */
function normalizeRules(input: Partial<OptimizeRules> | undefined): OptimizeRules {
  const d = DEFAULT_OPTIMIZE_RULES;
  const src = input ?? {};
  const num = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const levels = src.levels ?? d.levels;
  const days = Number(src.days);
  return {
    levels: {
      campaign: levels.campaign !== false,
      unit: levels.unit !== false,
      creative: levels.creative === true,
    },
    days: days === 3 || days === 7 ? days : 1,
    metric: src.metric === 'conversion' || src.metric === 'pay' ? src.metric : 'activation',
    waste: {
      enabled: src.waste?.enabled !== false,
      chargeYuan: num(src.waste?.chargeYuan, d.waste.chargeYuan),
    },
    highCost: {
      enabled: src.highCost?.enabled !== false,
      chargeYuan: num(src.highCost?.chargeYuan, d.highCost.chargeYuan),
      maxCostYuan: num(src.highCost?.maxCostYuan, d.highCost.maxCostYuan),
      minConv: Math.max(1, Math.round(num(src.highCost?.minConv, d.highCost.minConv))),
    },
    onlyRunning: src.onlyRunning !== false,
    respectExempt: src.respectExempt !== false,
  };
}

function metricOf(
  row: { conversionNum: number; activation: number; payCount: number },
  metric: OptimizeMetric,
): number {
  if (metric === 'conversion') return row.conversionNum;
  if (metric === 'pay') return row.payCount;
  return row.activation;
}

@Injectable()
export class OptimizeService {
  private readonly logger = new Logger('Optimize');

  constructor(
    private readonly manage: ManageService,
    private readonly report: ReportService,
    private readonly prisma: PrismaService,
  ) {}

  /* ---------------- 规则读写 ---------------- */

  private get rulesFile(): string {
    return path.join(paths.dataDir, 'optimize-rules.json');
  }

  getRules(): OptimizeRules {
    try {
      if (!fs.existsSync(this.rulesFile)) return normalizeRules(undefined);
      const raw = JSON.parse(fs.readFileSync(this.rulesFile, 'utf8')) as Partial<OptimizeRules>;
      return normalizeRules(raw);
    } catch {
      return normalizeRules(undefined);
    }
  }

  saveRules(input: Partial<OptimizeRules>): OptimizeRules {
    const rules = normalizeRules(input);
    if (!rules.waste.enabled && !rules.highCost.enabled) {
      throw new BadRequestException('至少启用一条规则（空耗 / 成本过高），否则没有可优化的对象');
    }
    if (!rules.levels.campaign && !rules.levels.unit && !rules.levels.creative) {
      throw new BadRequestException('至少选择一个层级');
    }
    try {
      fs.mkdirSync(path.dirname(this.rulesFile), { recursive: true });
      fs.writeFileSync(this.rulesFile, `${JSON.stringify(rules, null, 2)}\n`, { mode: 0o600 });
    } catch (e) {
      throw new BadRequestException(`规则保存失败：${(e as Error).message}`);
    }
    return rules;
  }

  /* ---------------- 豁免名单 ---------------- */

  /** 巡检的豁免名单：仓库 .runtime/pause-exempt.json（兼容 ids 数组与「ID: 说明」映射） */
  private loadExempt(): Set<string> {
    const candidates = [
      path.join(process.cwd(), '.runtime', 'pause-exempt.json'),
      path.join(process.cwd(), '..', '..', '.runtime', 'pause-exempt.json'),
      path.join(process.cwd(), '..', '..', '..', '.runtime', 'pause-exempt.json'),
      path.join(paths.dataDir, 'pause-exempt.json'),
    ];
    for (const file of candidates) {
      try {
        if (!fs.existsSync(file)) continue;
        const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
        if (Array.isArray(j.ids)) return new Set((j.ids as unknown[]).map(String));
        return new Set(
          Object.keys(j)
            .filter((k) => k !== '_note' && j[k] != null)
            .map(String),
        );
      } catch {
        /* 换下一个位置 */
      }
    }
    return new Set();
  }

  /* ---------------- 预览（只读，不动账户） ---------------- */

  async preview(advertiserIds: string[], input?: Partial<OptimizeRules>): Promise<OptimizePreview> {
    const rules = normalizeRules(input ?? this.getRules());
    const startedAt = Date.now();
    const endDate = dayjs().format('YYYY-MM-DD');
    const startDate = dayjs().subtract(rules.days - 1, 'day').format('YYYY-MM-DD');
    const metricLabel = METRIC_LABEL[rules.metric];

    const accounts = await this.prisma.oauthAccount.findMany({
      where: advertiserIds.length ? { advertiserId: { in: advertiserIds } } : { status: 'ACTIVE' },
      select: { advertiserId: true, accountName: true, readOnly: true, status: true },
    });
    const exempt = rules.respectExempt ? this.loadExempt() : new Set<string>();

    const scanned: Record<OptimizeLevel, number> = { campaign: 0, unit: 0, creative: 0 };
    const candidates: OptimizeCandidate[] = [];
    const failures: OptimizePreview['failures'] = [];
    let skippedReadOnly = 0;

    await this.mapWithConcurrency(accounts, 3, async (acc) => {
      if (acc.readOnly) {
        skippedReadOnly += 1;
        return;
      }
      try {
        const r = await this.scanAccount(acc.advertiserId, acc.accountName, rules, startDate, endDate, exempt);
        candidates.push(...r.candidates);
        scanned.campaign += r.scanned.campaign;
        scanned.unit += r.scanned.unit;
        scanned.creative += r.scanned.creative;
        if (r.warning) {
          failures.push({ advertiserId: acc.advertiserId, accountName: acc.accountName, message: r.warning });
        }
      } catch (e) {
        failures.push({
          advertiserId: acc.advertiserId,
          accountName: acc.accountName,
          message: (e as Error).message.slice(0, 200),
        });
      }
    });

    const order: Record<OptimizeLevel, number> = { campaign: 0, unit: 1, creative: 2 };
    candidates.sort((a, b) =>
      a.advertiserId === b.advertiserId
        ? order[a.level] - order[b.level] || b.charge - a.charge
        : a.advertiserId.localeCompare(b.advertiserId),
    );

    return {
      rules,
      startDate,
      endDate,
      metricLabel,
      candidates,
      scanned,
      skippedReadOnly,
      failures,
      tookMs: Date.now() - startedAt,
    };
  }

  /* ---------------- 紧急暂停（计划层，扫在投计划） ---------------- */

  /**
   * 扫出范围内所有「正在投放」的计划（putStatus = 1）。
   * 不看消耗、不看规则——紧急就是要立刻全停，所以只做「列出 + 标注」，不替用户过滤。
   * 代投只读账户跳过（平台侧没写权限）；豁免名单只做标记，由用户在确认框里自己决定。
   */
  async emergencyPreview(advertiserIds: string[]): Promise<EmergencyPreview> {
    const startedAt = Date.now();
    const accounts = await this.prisma.oauthAccount.findMany({
      where: advertiserIds.length ? { advertiserId: { in: advertiserIds } } : { status: 'ACTIVE' },
      select: { advertiserId: true, accountName: true, readOnly: true, status: true },
    });
    const exempt = this.loadExempt();
    const rows: EmergencyCampaign[] = [];
    const failures: EmergencyPreview['failures'] = [];
    let skippedReadOnly = 0;

    await this.mapWithConcurrency(accounts, 4, async (acc) => {
      if (acc.readOnly) {
        skippedReadOnly += 1;
        return;
      }
      try {
        const campaigns = await this.manage.listStructure(acc.advertiserId, 'campaign');
        for (const c of campaigns) {
          if (c.putStatus !== 1) continue;
          rows.push({
            advertiserId: acc.advertiserId,
            accountName: acc.accountName,
            campaignId: c.id,
            campaignName: c.name ?? null,
            exempt: exempt.has(c.id),
          });
        }
      } catch (e) {
        failures.push({
          advertiserId: acc.advertiserId,
          accountName: acc.accountName,
          message: (e as Error).message.slice(0, 200),
        });
      }
    });

    rows.sort((a, b) =>
      a.advertiserId === b.advertiserId
        ? String(a.campaignName ?? '').localeCompare(String(b.campaignName ?? ''))
        : a.advertiserId.localeCompare(b.advertiserId),
    );

    this.logger.warn(`紧急暂停预览：${rows.length} 个在投计划（跳过只读 ${skippedReadOnly} 户）`);
    return { rows, skippedReadOnly, failures, tookMs: Date.now() - startedAt };
  }

  /** 单账户扫描：结构（名称/状态/父级）+ 层级报表（消耗/转化） */
  private async scanAccount(
    advertiserId: string,
    accountName: string | null,
    rules: OptimizeRules,
    startDate: string,
    endDate: string,
    exempt: Set<string>,
  ): Promise<{
    candidates: OptimizeCandidate[];
    scanned: Record<OptimizeLevel, number>;
    warning?: string;
  }> {
    const candidates: OptimizeCandidate[] = [];
    const scanned: Record<OptimizeLevel, number> = { campaign: 0, unit: 0, creative: 0 };
    const warnings: string[] = [];

    const campaigns = await this.manage.listStructure(advertiserId, 'campaign');
    const campStatus = new Map(campaigns.map((c) => [c.id, c.putStatus]));
    const campName = new Map(campaigns.map((c) => [c.id, c.name]));

    /** 拉某层报表并按实体聚合（多天 → 求和） */
    const metricsOf = async (
      level: OptimizeLevel,
      keyOf: (r: { campaignId: string | null; unitId: string | null; creativeId: string | null }) => string | null,
    ) => {
      const page = await this.report.query(level, {
        advertiserId,
        startDate,
        endDate,
        granularity: 'DAILY',
        page: 1,
        pageSize: MAX_PAGE_SIZE,
      });
      const map = new Map<string, { charge: number; conv: number; hasConv: boolean }>();
      for (const row of page.rows) {
        const key = keyOf(row);
        if (!key) continue;
        const prev = map.get(key) ?? { charge: 0, conv: 0, hasConv: false };
        prev.charge += row.charge;
        prev.conv += metricOf(row, rules.metric);
        // 「空耗」不能只看一个口径：付费计划的激活数天然为 0，
        // 任何转化信号（激活/转化数/付费）有值就不算空耗，否则会把付费计划全判成空耗。
        if (row.activation > 0 || row.conversionNum > 0 || row.payCount > 0) prev.hasConv = true;
        map.set(key, prev);
      }
      return map;
    };

    /** 命中判定 */
    const decide = (
      m: { charge: number; conv: number; hasConv: boolean },
    ): { reason: OptimizeCandidate['reason']; text: string } | null => {
      const c = Math.round(m.charge * 100) / 100;
      if (rules.waste.enabled && c >= rules.waste.chargeYuan && !m.hasConv) {
        return { reason: 'waste', text: `消耗 ¥${c.toFixed(2)} 仍无任何转化（激活/转化/付费全为 0）` };
      }
      if (rules.highCost.enabled && c >= rules.highCost.chargeYuan && m.conv >= rules.highCost.minConv) {
        const cost = c / m.conv;
        if (cost >= rules.highCost.maxCostYuan) {
          return {
            reason: 'highCost',
            text: `${METRIC_LABEL[rules.metric]}成本 ¥${cost.toFixed(2)}（¥${c.toFixed(2)} / ${m.conv}），高于 ¥${rules.highCost.maxCostYuan}`,
          };
        }
      }
      return null;
    };

    /* ---- 计划 ---- */
    // 组结构在「创意层」也要用：创意结构只带 unit_id，父级在投状态得靠组→计划的映射
    let unitList: Array<{ id: string; name: string | null; putStatus: number; campaignId: string | null }> = [];
    if (rules.levels.campaign) {
      const metrics = await metricsOf('campaign', (r) => r.campaignId);
      for (const c of campaigns) {
        if (rules.onlyRunning && c.putStatus !== 1) continue;
        if (exempt.has(c.id)) continue;
        const m = metrics.get(c.id);
        if (!m) continue; // 无消耗记录 → 不进候选
        scanned.campaign += 1;
        const hit = decide(m);
        if (!hit) continue;
        candidates.push({
          advertiserId,
          accountName,
          level: 'campaign',
          id: c.id,
          name: c.name,
          campaignId: c.id,
          campaignName: c.name,
          unitId: null,
          putStatus: c.putStatus,
          charge: Math.round(m.charge * 100) / 100,
          conv: m.conv,
          cost: m.conv > 0 ? Math.round((m.charge / m.conv) * 100) / 100 : 0,
          reason: hit.reason,
          reasonText: hit.text,
        });
      }
    }

    /* ---- 广告组 ---- */
    if (rules.levels.unit) {
      unitList = await this.manage.listStructure(advertiserId, 'unit');
      const metrics = await metricsOf('unit', (r) => r.unitId);
      for (const u of unitList) {
        if (rules.onlyRunning && u.putStatus !== 1) continue;
        // 所属计划已暂停：组挂着也投不出去，不要重复「暂停」刷屏
        const pStatus = u.campaignId ? campStatus.get(u.campaignId) : undefined;
        if (rules.onlyRunning && pStatus != null && pStatus !== 1) continue;
        if (u.campaignId && exempt.has(u.campaignId)) continue;
        const m = metrics.get(u.id);
        if (!m) continue;
        scanned.unit += 1;
        const hit = decide(m);
        if (!hit) continue;
        candidates.push({
          advertiserId,
          accountName,
          level: 'unit',
          id: u.id,
          name: u.name,
          campaignId: u.campaignId,
          campaignName: u.campaignId ? (campName.get(u.campaignId) ?? null) : null,
          unitId: u.id,
          putStatus: u.putStatus,
          charge: Math.round(m.charge * 100) / 100,
          conv: m.conv,
          cost: m.conv > 0 ? Math.round((m.charge / m.conv) * 100) / 100 : 0,
          reason: hit.reason,
          reasonText: hit.text,
        });
      }
    }

    /* ---- 创意 ---- */
    if (rules.levels.creative) {
      if (!unitList.length) unitList = await this.manage.listStructure(advertiserId, 'unit');
      const unitMap = new Map(unitList.map((u) => [u.id, u]));
      const creatives = await this.manage.listStructure(advertiserId, 'creative');
      const metrics = await metricsOf('creative', (r) => r.creativeId);
      for (const cr of creatives) {
        if (rules.onlyRunning && cr.putStatus !== 1) continue;
        const parentUnit = cr.unitId ? unitMap.get(cr.unitId) : undefined;
        if (rules.onlyRunning && parentUnit && parentUnit.putStatus !== 1) continue;
        const pCampaign = cr.campaignId ?? parentUnit?.campaignId ?? null;
        if (rules.onlyRunning && pCampaign && campStatus.get(pCampaign) !== 1) continue;
        if (pCampaign && exempt.has(pCampaign)) continue;
        const m = metrics.get(cr.id);
        if (!m) continue;
        scanned.creative += 1;
        const hit = decide(m);
        if (!hit) continue;
        candidates.push({
          advertiserId,
          accountName,
          level: 'creative',
          id: cr.id,
          name: cr.name,
          campaignId: pCampaign,
          campaignName: pCampaign ? (campName.get(pCampaign) ?? null) : null,
          unitId: cr.unitId,
          putStatus: cr.putStatus,
          charge: Math.round(m.charge * 100) / 100,
          conv: m.conv,
          cost: m.conv > 0 ? Math.round((m.charge / m.conv) * 100) / 100 : 0,
          reason: hit.reason,
          reasonText: hit.text,
        });
      }
    }

    return {
      candidates,
      scanned,
      warning: warnings.length ? warnings.join('；') : undefined,
    };
  }

  /* ---------------- 执行（暂停） ---------------- */

  async apply(items: Array<{ advertiserId: string; level: OptimizeLevel; id: string }>): Promise<OptimizeApplyResult> {
    if (!items.length) throw new BadRequestException('没有要处理的条目');
    const groups = new Map<string, { advertiserId: string; level: OptimizeLevel; ids: string[] }>();
    for (const it of items) {
      const level: OptimizeLevel =
        it.level === 'creative' ? 'creative' : it.level === 'unit' ? 'unit' : 'campaign';
      const key = `${it.advertiserId}|${level}`;
      const g = groups.get(key);
      if (g) g.ids.push(String(it.id));
      else groups.set(key, { advertiserId: it.advertiserId, level, ids: [String(it.id)] });
    }

    const results: OptimizeApplyResult['results'] = [];
    for (const g of groups.values()) {
      try {
        const r = await this.manage.setStatus(g.advertiserId, g.level, g.ids, 'PAUSE');
        const okSet = new Set((r.succeeded ?? []).map(String));
        for (const id of g.ids) {
          if (okSet.has(id)) {
            results.push({ advertiserId: g.advertiserId, level: g.level, id, ok: true });
          } else {
            const err = (r.errors ?? []).find((e) => {
              const text = typeof e === 'string' ? e : JSON.stringify(e);
              return text.includes(id);
            });
            results.push({
              advertiserId: g.advertiserId,
              level: g.level,
              id,
              ok: false,
              message:
                err != null
                  ? (typeof err === 'string' ? err : JSON.stringify(err)).slice(0, 200)
                  : '平台未返回该条的成功结果',
            });
          }
        }
      } catch (e) {
        const msg = (e as Error).message.slice(0, 200);
        for (const id of g.ids) {
          results.push({ advertiserId: g.advertiserId, level: g.level, id, ok: false, message: msg });
        }
      }
    }

    const paused = results.filter((r) => r.ok).length;
    this.logger.log(`一键优化：请求 ${items.length}，成功暂停 ${paused}`);
    return { requested: items.length, paused, results };
  }

  /* ---------------- 小工具 ---------------- */

  private async mapWithConcurrency<T>(list: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
      for (;;) {
        const i = cursor;
        cursor += 1;
        if (i >= list.length) return;
        await fn(list[i]);
      }
    });
    await Promise.all(workers);
  }
}
