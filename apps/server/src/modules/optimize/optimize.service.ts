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
/** 投放目标口径：激活 / 注册 / 付费（平台 ocpx_action_type：180 / 396 / 190·191·739） */
export type OptimizeTarget = 'activation' | 'register' | 'pay';

/** 单个投放目标的关闭条件 */
export interface TargetRule {
  enabled: boolean;
  /** 空耗：消耗 ≥ 该值 且 该目标转化数 = 0 */
  wasteChargeYuan: number;
  /** 成本过高：消耗 ≥ 该值 */
  highCostChargeYuan: number;
  /** 且该目标转化数 ≥ minConv */
  minConv: number;
  /** 且单体成本 ≥ maxCostYuan */
  maxCostYuan: number;
}

export interface OptimizeRules {
  /** 参与扫描的层级（创意默认关：组停了创意自然不投） */
  levels: { campaign: boolean; unit: boolean; creative: boolean };
  /** 数据区间：1 = 今天，3 = 近 3 天，7 = 近 7 天 */
  days: 1 | 3 | 7;
  /** 按投放目标分别设置关闭条件（激活 / 注册 / 付费各一套阈值） */
  targets: Record<OptimizeTarget, TargetRule>;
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
  /** 投放目标（other = 表单/线索等没有单独规则的目标，不参与优化） */
  target: OptimizeTarget | 'other';
  targetLabel: string;
  /** 实际用的考核口径（计划自身目标未启用时回退到已启用口径） */
  judge: OptimizeTarget;
  judgeLabel: string;
  /** 该考核口径对应的转化数（激活数 / 注册数 / 付费数） */
  conv: number;
  charge: number;
  /** 单体成本（conv > 0 才有意义） */
  cost: number;
  reason: 'waste' | 'highCost';
  reasonText: string;
}

export interface OptimizePreview {
  rules: OptimizeRules;
  startDate: string;
  endDate: string;
  candidates: OptimizeCandidate[];
  /** 扫了多少条在投条目（按层级） */
  scanned: Record<OptimizeLevel, number>;
  /** 因代投只读被跳过的账户数（不算失败） */
  skippedReadOnly: number;
  /** 因为目标没开规则而被跳过的条目数（按目标） */
  skippedByTarget: Record<OptimizeTarget | 'other', number>;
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

const TARGET_LABEL: Record<OptimizeTarget | 'other', string> = {
  activation: '激活',
  register: '注册',
  pay: '付费',
  other: '其他',
};

/**
 * 平台 ocpx_action_type → 投放目标（来源：官方原生报表接口文档的转化目标枚举）
 *   180 激活 / 396 注册 / 190 付费 / 191 首日 ROI / 739 7 日付费次数 / 395 订单支付
 * 其余（53 表单、348 有效线索、773 关键行为…）统一归 other，不参与任何规则。
 */
/** 回退考核口径的优先级：激活 > 注册 > 付费 */
const JUDGE_ORDER: OptimizeTarget[] = ['activation', 'register', 'pay'];

function targetOfAction(code: unknown): OptimizeTarget | 'other' {
  const n = Number(code);
  if (n === 180) return 'activation';
  if (n === 396) return 'register';
  if (n === 190 || n === 191 || n === 739 || n === 395) return 'pay';
  return 'other';
}

/** 某目标对应的报表转化数（激活数 / 注册数 / 付费数） */
function convOfTarget(
  row: { activation: number; registerCount: number; payCount: number },
  target: OptimizeTarget,
): number {
  if (target === 'register') return row.registerCount;
  if (target === 'pay') return row.payCount;
  return row.activation;
}

export const DEFAULT_OPTIMIZE_RULES: OptimizeRules = {
  levels: { campaign: true, unit: true, creative: false },
  days: 1,
  targets: {
    // 默认值偏保守：至少 3 个转化才判「成本过高」，避免把刚起量、样本只有 1~2 个的计划误杀
    activation: { enabled: true, wasteChargeYuan: 30, highCostChargeYuan: 50, minConv: 3, maxCostYuan: 30 },
    register: { enabled: true, wasteChargeYuan: 30, highCostChargeYuan: 50, minConv: 3, maxCostYuan: 30 },
    // 付费成本天然更高，阈值放宽
    pay: { enabled: true, wasteChargeYuan: 50, highCostChargeYuan: 100, minConv: 3, maxCostYuan: 60 },
  },
  onlyRunning: true,
  respectExempt: true,
};

/** 规则归一化：前端传来的脏值（字符串、负数、缺字段）统一兜成合法值 */
function normalizeRules(input?: (Partial<OptimizeRules> & Record<string, unknown>) | null): OptimizeRules {
  const d = DEFAULT_OPTIMIZE_RULES;
  const src = (input ?? {}) as Partial<OptimizeRules> & Record<string, unknown>;
  const num = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const levels = (src.levels ?? d.levels) as OptimizeRules['levels'];
  const days = Number(src.days);

  /**
   * 兼容旧版规则（metric + waste + highCost 单一套阈值）：
   * 老配置等价于「只对当时选的那个口径开规则」，其余目标关掉，
   * 免得升级后突然按默认值去关用户没配过的目标。
   */
  const legacy = src as {
    metric?: string;
    waste?: { enabled?: boolean; chargeYuan?: number };
    highCost?: { enabled?: boolean; chargeYuan?: number; minConv?: number; maxCostYuan?: number };
  };
  const hasTargets = src.targets != null && typeof src.targets === 'object';
  const legacyMetric: OptimizeTarget =
    legacy.metric === 'pay' ? 'pay' : legacy.metric === 'conversion' ? 'activation' : 'activation';

  const targets = {} as Record<OptimizeTarget, TargetRule>;
  for (const key of ['activation', 'register', 'pay'] as const) {
    const fromSrc = hasTargets ? ((src.targets as Record<string, Partial<TargetRule>>)[key] ?? {}) : {};
    const base = hasTargets
      ? {
          enabled: fromSrc.enabled !== false,
          wasteChargeYuan: num(fromSrc.wasteChargeYuan, d.targets[key].wasteChargeYuan),
          highCostChargeYuan: num(fromSrc.highCostChargeYuan, d.targets[key].highCostChargeYuan),
          minConv: Math.max(1, Math.round(num(fromSrc.minConv, d.targets[key].minConv))),
          maxCostYuan: num(fromSrc.maxCostYuan, d.targets[key].maxCostYuan),
        }
      : key === legacyMetric && (legacy.waste || legacy.highCost)
        ? {
            enabled: legacy.waste?.enabled !== false || legacy.highCost?.enabled !== false,
            wasteChargeYuan: num(legacy.waste?.chargeYuan, d.targets[key].wasteChargeYuan),
            highCostChargeYuan: num(legacy.highCost?.chargeYuan, d.targets[key].highCostChargeYuan),
            minConv: Math.max(1, Math.round(num(legacy.highCost?.minConv, d.targets[key].minConv))),
            maxCostYuan: num(legacy.highCost?.maxCostYuan, d.targets[key].maxCostYuan),
          }
        : { ...d.targets[key], enabled: key === legacyMetric };
    targets[key] = base;
  }

  return {
    levels: {
      campaign: levels.campaign !== false,
      unit: levels.unit !== false,
      creative: levels.creative === true,
    },
    days: days === 3 || days === 7 ? days : 1,
    targets,
    onlyRunning: src.onlyRunning !== false,
    respectExempt: src.respectExempt !== false,
  };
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
      const raw = JSON.parse(fs.readFileSync(this.rulesFile, 'utf8')) as Record<string, unknown>;
      return normalizeRules(raw as Partial<OptimizeRules> & Record<string, unknown>);
    } catch {
      return normalizeRules(undefined);
    }
  }

  saveRules(input: Partial<OptimizeRules>): OptimizeRules {
    const rules = normalizeRules(input as Partial<OptimizeRules> & Record<string, unknown>);
    const anyTarget = (['activation', 'register', 'pay'] as const).some((k) => rules.targets[k].enabled);
    if (!anyTarget) {
      throw new BadRequestException('至少启用一个投放目标（激活 / 注册 / 付费），否则没有可优化的对象');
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
    const rules = normalizeRules((input ?? this.getRules()) as Partial<OptimizeRules> & Record<string, unknown>);
    const startedAt = Date.now();
    const endDate = dayjs().format('YYYY-MM-DD');
    const startDate = dayjs().subtract(rules.days - 1, 'day').format('YYYY-MM-DD');

    const accounts = await this.prisma.oauthAccount.findMany({
      where: advertiserIds.length ? { advertiserId: { in: advertiserIds } } : { status: 'ACTIVE' },
      select: { advertiserId: true, accountName: true, readOnly: true, status: true },
    });
    const exempt = rules.respectExempt ? this.loadExempt() : new Set<string>();

    const scanned: Record<OptimizeLevel, number> = { campaign: 0, unit: 0, creative: 0 };
    const skippedByTarget: Record<OptimizeTarget | 'other', number> = {
      activation: 0,
      register: 0,
      pay: 0,
      other: 0,
    };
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
        for (const k of ['activation', 'register', 'pay', 'other'] as const) {
          skippedByTarget[k] += r.skipped[k] ?? 0;
        }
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
      candidates,
      scanned,
      skippedReadOnly,
      skippedByTarget,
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

  /** 单账户扫描：结构（名称/状态/父级/投放目标）+ 层级报表（消耗/转化） */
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
    skipped: Record<OptimizeTarget | 'other', number>;
    warning?: string;
  }> {
    const candidates: OptimizeCandidate[] = [];
    const scanned: Record<OptimizeLevel, number> = { campaign: 0, unit: 0, creative: 0 };
    const skipped: Record<OptimizeTarget | 'other', number> = { activation: 0, register: 0, pay: 0, other: 0 };
    const warnings: string[] = [];

    const campaigns = await this.manage.listStructure(advertiserId, 'campaign');
    const campStatus = new Map(campaigns.map((c) => [c.id, c.putStatus]));
    const campName = new Map(campaigns.map((c) => [c.id, c.name]));

    // 计划层拿不到转化目标（campaign_ocpx_action_type 实测恒为 0），只能由组反推：
    // 一个计划下多数组的 ocpx_action_type 就是该计划的投放目标。
    const units = await this.manage.listStructure(advertiserId, 'unit');
    const unitTarget = new Map<string, OptimizeTarget | 'other'>();
    const campVotes = new Map<string, Map<OptimizeTarget, number>>();
    for (const u of units) {
      const t = targetOfAction((u.raw as Record<string, unknown> | null)?.ocpx_action_type);
      unitTarget.set(u.id, t);
      if (!u.campaignId || t === 'other') continue;
      const votes = campVotes.get(u.campaignId) ?? new Map<OptimizeTarget, number>();
      votes.set(t, (votes.get(t) ?? 0) + 1);
      campVotes.set(u.campaignId, votes);
    }
    const campTarget = new Map<string, OptimizeTarget | 'other'>();
    for (const c of campaigns) {
      const votes = campVotes.get(c.id);
      if (!votes || votes.size === 0) {
        campTarget.set(c.id, 'other');
        continue;
      }
      const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      campTarget.set(c.id, best[0]);
    }

    /** 拉某层报表并按实体聚合（多天求和；三个转化口径都留着，按目标取用） */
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
      const map = new Map<string, { charge: number; activation: number; registerCount: number; payCount: number }>();
      for (const row of page.rows) {
        const key = keyOf(row);
        if (!key) continue;
        const prev = map.get(key) ?? { charge: 0, activation: 0, registerCount: 0, payCount: 0 };
        prev.charge += row.charge;
        prev.activation += row.activation;
        prev.registerCount += row.registerCount;
        prev.payCount += row.payCount;
        map.set(key, prev);
      }
      return map;
    };

    /**
     * 命中判定：消耗达标 + 该目标自己的转化数/成本。
     * 每个投放目标一套阈值 —— 付费成本天然比激活高，混在一起判会把付费计划全误杀。
     */
    /**
     * 命中判定。
     * 「目标」是**考核口径**，不是扫描范围：所有账户的所有在投条目都会走到这里。
     * 取规则的口径顺序：计划自己的投放目标（若启用）→ 否则退回已启用的口径（激活 > 注册 > 付费）。
     * 这样「只开激活目标」= 全部计划都按激活数/激活成本考核，而不是只扫激活户。
     */
    const decide = (
      m: { charge: number; activation: number; registerCount: number; payCount: number },
      target: OptimizeTarget | 'other',
    ): {
      reason: OptimizeCandidate['reason'];
      text: string;
      conv: number;
      judge: OptimizeTarget;
    } | null => {
      const c = Math.round(m.charge * 100) / 100;
      if (target === 'other') {
        // 表单/线索等不在三个目标里的计划照旧不碰（它们的激活/付费数为 0，按激活口径判会全被误杀）
        skipped.other += 1;
        return null;
      }
      const judge: OptimizeTarget = rules.targets[target].enabled
        ? target
        : JUDGE_ORDER.find((t) => rules.targets[t].enabled) ?? target;
      const rule = rules.targets[judge];
      const conv = convOfTarget(m, judge);
      const label = TARGET_LABEL[judge];
      if (c >= rule.wasteChargeYuan && conv === 0) {
        return { reason: 'waste', conv, judge, text: `消耗 ¥${c.toFixed(2)} 仍无${label}（${label}数 0）` };
      }
      if (c >= rule.highCostChargeYuan && conv >= rule.minConv) {
        const cost = c / conv;
        if (cost >= rule.maxCostYuan) {
          return {
            reason: 'highCost',
            conv,
            judge,
            text: `${label}成本 ¥${cost.toFixed(2)}（¥${c.toFixed(2)} / ${conv}），高于 ¥${rule.maxCostYuan}`,
          };
        }
      }
      return null;
    };

    const push = (
      level: OptimizeLevel,
      item: {
        id: string;
        name: string | null;
        campaignId: string | null;
        campaignName: string | null;
        unitId: string | null;
        putStatus: number;
      },
      m: { charge: number; activation: number; registerCount: number; payCount: number },
      target: OptimizeTarget | 'other',
    ) => {
      const hit = decide(m, target);
      if (!hit) return;
      candidates.push({
        advertiserId,
        accountName,
        level,
        id: item.id,
        name: item.name,
        campaignId: item.campaignId,
        campaignName: item.campaignName,
        unitId: item.unitId,
        putStatus: item.putStatus,
        target,
        targetLabel: TARGET_LABEL[target],
        judge: hit.judge,
        judgeLabel: TARGET_LABEL[hit.judge],
        charge: Math.round(m.charge * 100) / 100,
        conv: hit.conv,
        cost: hit.conv > 0 ? Math.round((m.charge / hit.conv) * 100) / 100 : 0,
        reason: hit.reason,
        reasonText: hit.text,
      });
    };

    /* ---- 计划 ---- */
    if (rules.levels.campaign) {
      const metrics = await metricsOf('campaign', (r) => r.campaignId);
      for (const c of campaigns) {
        if (rules.onlyRunning && c.putStatus !== 1) continue;
        if (exempt.has(c.id)) continue;
        const m = metrics.get(c.id);
        if (!m) continue; // 无消耗记录 → 不进候选
        scanned.campaign += 1;
        push(
          'campaign',
          { id: c.id, name: c.name, campaignId: c.id, campaignName: c.name, unitId: null, putStatus: c.putStatus },
          m,
          campTarget.get(c.id) ?? 'other',
        );
      }
    }

    /* ---- 广告组 ---- */
    if (rules.levels.unit) {
      const metrics = await metricsOf('unit', (r) => r.unitId);
      for (const u of units) {
        if (rules.onlyRunning && u.putStatus !== 1) continue;
        // 所属计划已暂停：组挂着也投不出去，不要重复「暂停」刷屏
        const pStatus = u.campaignId ? campStatus.get(u.campaignId) : undefined;
        if (rules.onlyRunning && pStatus != null && pStatus !== 1) continue;
        if (u.campaignId && exempt.has(u.campaignId)) continue;
        const m = metrics.get(u.id);
        if (!m) continue;
        scanned.unit += 1;
        push(
          'unit',
          {
            id: u.id,
            name: u.name,
            campaignId: u.campaignId,
            campaignName: u.campaignId ? (campName.get(u.campaignId) ?? null) : null,
            unitId: u.id,
            putStatus: u.putStatus,
          },
          m,
          unitTarget.get(u.id) ?? 'other',
        );
      }
    }

    /* ---- 创意 ---- */
    if (rules.levels.creative) {
      const unitMap = new Map(units.map((u) => [u.id, u]));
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
        const target = cr.unitId
          ? (unitTarget.get(cr.unitId) ?? 'other')
          : pCampaign
            ? (campTarget.get(pCampaign) ?? 'other')
            : 'other';
        push(
          'creative',
          {
            id: cr.id,
            name: cr.name,
            campaignId: pCampaign,
            campaignName: pCampaign ? (campName.get(pCampaign) ?? null) : null,
            unitId: cr.unitId,
            putStatus: cr.putStatus,
          },
          m,
          target,
        );
      }
    }

    return {
      candidates,
      scanned,
      skipped,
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
