/* eslint-disable */
/**
 * 整点播报（钉钉私群）—— 2026-11-27 起默认推送通道
 *
 * 数据口径（与日报表一致）：
 *   消耗 = charge，展示 = aclick（信息流素材曝光），点击 = bclick，
 *   行为率 = bclick / aclick，激活 = activation，付费 = payCount。
 *   合计取 totals，分户取 accounts[]。
 *
 * 「一定要更新了再推准确数据」怎么保证：
 *   /api/report/overview 对**今天**永远走平台实时接口（过去日期才读本地库），
 *   每次调用都会重新拉一次平台并回写本地，因此这里每推一次就是一次实时拉取；
 *   卡片头部会打印实际读取时刻，便于核对「这份数据是几点拉的」。
 *   平台实时报表本身有 5~15 分钟延迟，卡片会标明，避免误读成「停投」。
 *
 * 出价与预算不写死：每户实时读在投计划的组出价 / 计划预算 / 账户预算。
 *
 * 用法：
 *   node tools/push-hourly.cjs                     # 推送
 *   node tools/push-hourly.cjs --dry               # 只打印不推送
 *   node tools/push-hourly.cjs --label=19:00       # 覆盖标题时间（定时任务用）
 *   node tools/push-hourly.cjs --suffix=-1127      # 计划名日期后缀
 *   node tools/push-hourly.cjs --date=2026-11-27
 *   node tools/push-hourly.cjs --quiet
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'monitor.config.json'), 'utf-8'));
const API = CFG.api;
const DRY = process.argv.includes('--dry');
const QUIET = process.argv.includes('--quiet');
const STATE_PATH = path.join(ROOT, '.runtime', 'push-hourly-state.json');

const DWS_JS =
  process.env.DWS_JS ||
  path.join(
    process.env.USERPROFILE || process.env.HOME || '',
    '.workbuddy/binaries/node/cli-connector-packages/node_modules/dingtalk-workspace-cli/bin/dws.js',
  );

const ALL_ACCOUNTS = [
  { id: '130483619', tag: '619', label: '信息流·激活', kind: 'act' },
  { id: '130483620', tag: '620', label: '信息流·付费', kind: 'pay' },
  { id: '130483621', tag: '621', label: '搜索·激活', kind: 'act' },
  { id: '130483622', tag: '622', label: '搜索·付费', kind: 'pay' },
];

const argv = (k, def) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || def;
const SUFFIX = argv('suffix', '-1127');
const WINDOW_TEXT = argv('window', '长期投放 · 不限时段');
/** --only=619,620：只播报指定户（当天只有部分户在投时用，避免整条 ⚠️ 噪音） */
const ONLY_TAGS = String(argv('only', ''))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const ACCOUNTS = ONLY_TAGS.length ? ALL_ACCOUNTS.filter((a) => ONLY_TAGS.includes(a.tag)) : ALL_ACCOUNTS;

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const dateArg = argv('date', '');
const ymd = /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : todayStr;
const hhmm = argv('label', `${pad(now.getHours())}:${pad(now.getMinutes())}`);
const hms = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

const log = (m) => console.log(`[${hhmm}] ${m}`);
const f2 = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : (Math.round(Number(n) * 100) / 100).toFixed(2));
const money = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : f2(n));
const perCost = (c, n) => (Number(n) > 0 ? f2(Number(c) / Number(n)) : '—');

async function api(p, body, timeout = 60000) {
  const res = await fetch(API + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeout),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`${p} → HTTP ${res.status} ${txt.slice(0, 160)}`);
  try {
    return JSON.parse(txt);
  } catch {
    throw new Error(`${p} → 非 JSON：${txt.slice(0, 120)}`);
  }
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
  } catch {
    return {};
  }
}
function writeState(obj) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(obj, null, 1), 'utf-8');
  } catch (e) {
    log(`写快照失败：${e.message}`);
  }
}

function pushDingtalk(card) {
  if (!QUIET) console.log('--- 卡片 ---\n' + card + '\n-----------');
  if (DRY || !CFG.dingtalk.enabled) {
    log('未推送（dry 或 dingtalk.enabled=false）');
    return { ok: true, skipped: true };
  }
  const target = CFG.dingtalk.groupId || CFG.dingtalk.group;
  const res = spawnSync(
    process.execPath,
    [DWS_JS, 'chat', '+send-to-group', '--group', target, '--content', card, '--yes', '--format', 'json'],
    { encoding: 'utf-8', timeout: 60000 },
  );
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  const ok = res.status === 0 && !/"success"\s*:\s*false/.test(out);
  log(`钉钉推送${ok ? '成功' : '失败'}：${out.replace(/\s+/g, ' ').slice(0, 240)}`);
  return { ok, out };
}

/** 单计划出价压缩：≤5 档逐个列（阶梯 4/5/6/7/8），多了给区间 */
function bidText(bids) {
  const v = [...new Set(bids.filter((b) => Number(b) > 0).map(Number))].sort((a, b) => a - b);
  if (!v.length) return '—';
  if (v.length <= 5) return v.join('/');
  return `${v[0]}~${v[v.length - 1]}`;
}

/** 多计划合并展示：不同计划的出价用 · 隔开，避免把「阶梯+人群包」混成一个区间 */
function bidsText(plans) {
  if (!plans || !plans.length) return '—';
  return plans.map((p) => bidText(p.bids)).join(' · ');
}

/** 每户在投计划：状态 + 计划预算 + 组出价（失败降级 null，不阻断播报） */
async function planInfo(acc) {
  try {
    const list = await api('/api/manage/structure', { advertiserId: acc.id, level: 'campaign' }, 45000);
    const arr = Array.isArray(list) ? list : list.rows || [];
    // 计划名后缀可能是 -1130 / -1130B / -1130-2（同日后缀补建），三种都要认
    const re = new RegExp(`-${SUFFIX.replace(/^-/, '')}[A-Z]?(?:-\\d+)?$`);
    const mine = arr.filter((p) => re.test(String(p.name || p.campaignName || '')));
    if (!mine.length) return { found: false, running: 0, total: 0, budget: '—', bids: [], units: 0, plans: [] };

    const running = mine.filter((p) => Number(p.putStatus) === 1);
    const budgets = mine.map((p) => Number(p.dayBudgetYuan ?? 0));
    const budgetTxt = budgets.every((b) => b === 0) ? '不限' : budgets.map((b) => (b === 0 ? '不限' : b)).join('+');

    // 只读在投计划的组，拿真实出价（阶梯测试必须看实际值，不能写死）
    let units = 0;
    const plans = [];
    for (const p of running) {
      const cid = String(p.campaignId || p.id);
      try {
        const us = await api('/api/manage/structure', { advertiserId: acc.id, level: 'unit', campaignId: cid }, 45000);
        const ul = Array.isArray(us) ? us : us.rows || [];
        units += ul.length;
        plans.push({ bids: ul.map((u) => u.bidYuan), units: ul.length });
      } catch {
        /* 单计划读组失败不阻断 */
      }
    }
    return {
      found: true,
      running: running.length,
      total: mine.length,
      budget: budgetTxt,
      bids: plans.flatMap((p) => p.bids),
      units,
      plans,
    };
  } catch (e) {
    log(`${acc.tag} 计划读取失败：${String(e.message).slice(0, 90)}`);
    return null;
  }
}

(async () => {
  const ids = ACCOUNTS.map((a) => a.id);

  // —— 实时拉数（今天走平台接口，每次推送都重新拉）——
  const t0 = Date.now();
  const ov = await api(
    '/api/report/overview',
    { advertiserIds: ids, startDate: ymd, endDate: ymd, granularity: 'DAILY' },
    120000,
  );
  const pullMs = Date.now() - t0;

  const totals = ov.totals || {};
  const byId = new Map((ov.accounts || []).map((a) => [String(a.advertiserId), a]));
  const rows = ACCOUNTS.map((a) => {
    const r = byId.get(a.id) || {};
    return {
      acc: a,
      charge: Number(r.charge || 0),
      show: Number(r.show || 0),
      click: Number(r.bclick || 0),
      act: Number(r.activation || 0),
      pay: Number(r.payCount || 0),
    };
  });
  const sum = rows.reduce(
    (s, r) => ({
      charge: s.charge + r.charge,
      show: s.show + r.show,
      click: s.click + r.click,
      act: s.act + r.act,
      pay: s.pay + r.pay,
    }),
    { charge: 0, show: 0, click: 0, act: 0, pay: 0 },
  );
  const totalCharge = totals.charge != null ? Number(totals.charge) : sum.charge;

  // —— 环比上次 ——
  const allState = readState();
  const prev = allState[ymd] || null;
  let deltaLine = '本次为今日首条播报，此后每条给出环比增量';
  if (prev) {
    const dCharge = totalCharge - Number(prev.charge || 0);
    const dAct = sum.act - Number(prev.act || 0);
    const dPay = sum.pay - Number(prev.pay || 0);
    const mins = Math.max(1, Math.round((now.getTime() - new Date(prev.at).getTime()) / 60000));
    deltaLine = `环比上次（${prev.label || '—'}，${mins} 分钟）：消耗 **${dCharge >= 0 ? '+' : ''}${money(dCharge)} 元**｜激活 ${dAct >= 0 ? '+' : ''}${dAct}｜付费 ${dPay >= 0 ? '+' : ''}${dPay}`;
  }

  // —— 计划态（并发）——
  const infos = await Promise.all(ACCOUNTS.map((a) => planInfo(a)));

  // 账户预算（实时读，四户并发；失败降级为配置值）
  const budgets = await Promise.all(
    ACCOUNTS.map(async (a) => {
      try {
        const r = await api('/api/manage/advertiser-budget/get', { advertiserId: a.id }, 30000);
        const li = Number(r.day_budget ?? r.dayBudget ?? 0);
        return li > 0 ? `${a.tag}:${li / 1000}元` : `${a.tag}:不限`;
      } catch {
        return null;
      }
    }),
  );

  const runningCount = infos.filter((s) => s && s.running > 0).length;

  const lineOf = (r, info) => {
    const a = r.acc;
    const parts = [`**${a.tag} ${a.label}**：消耗 ${money(r.charge)}`];
    parts.push(`激活 ${r.act}（${perCost(r.charge, r.act)}）`);
    if (a.kind === 'pay' || r.pay > 0) parts.push(`付费 ${r.pay}`);
    if (info && !info.found) parts.push('今日未建计划');
    else if (info && info.running === 0) parts.push('⚠️ 计划未在投');
    else if (info) parts.push(`出价 ${bidsText(info.plans)}｜${info.units} 组在跑`);
    return '- ' + parts.join('｜');
  };

  const actionRatio = sum.show > 0 ? (sum.click / sum.show) * 100 : 0;
  const viewOf = (a) => (a.label.startsWith('信息流') ? '信息流' : '搜索');
  const agg = (pred) =>
    rows
      .filter((r) => pred(r.acc))
      .reduce((s, r) => ({ charge: s.charge + r.charge, act: s.act + r.act, pay: s.pay + r.pay }), {
        charge: 0,
        act: 0,
        pay: 0,
      });
  const infoAgg = agg((a) => viewOf(a) === '信息流');
  const searchAgg = agg((a) => viewOf(a) === '搜索');
  const actAgg = agg((a) => a.kind === 'act');
  const payAgg = agg((a) => a.kind === 'pay');

  const budgetLine = budgets.filter(Boolean).join(' / ');
  const mmdd = ymd.slice(5, 7) + ymd.slice(8, 10);
  const viewParts = [];
  if (infoAgg.charge > 0 || infoAgg.act > 0) viewParts.push(`信息流 ${money(infoAgg.charge)}（激活 ${infoAgg.act} / ${perCost(infoAgg.charge, infoAgg.act)}）`);
  if (searchAgg.charge > 0 || searchAgg.act > 0) viewParts.push(`搜索 ${money(searchAgg.charge)}（激活 ${searchAgg.act} / ${perCost(searchAgg.charge, searchAgg.act)}）`);
  const kindParts = [];
  if (actAgg.charge > 0 || actAgg.act > 0) kindParts.push(`激活户 ${money(actAgg.charge)}（激活 ${actAgg.act} / ${perCost(actAgg.charge, actAgg.act)}）`);
  if (payAgg.charge > 0 || payAgg.act > 0 || payAgg.pay > 0)
    kindParts.push(`付费户 ${money(payAgg.charge)}（激活 ${payAgg.act} / ${perCost(payAgg.charge, payAgg.act)}，付费 ${payAgg.pay}）`);
  const card = [
    `### ${mmdd} ${ACCOUNTS.length === 4 ? '四户' : ACCOUNTS.length + ' 户'}投放播报（${hhmm}）`,
    `> ${WINDOW_TEXT}｜数据时间 ${hms}（平台实时拉取，耗时 ${(pullMs / 1000).toFixed(1)}s，报表延迟约 5~15 分钟）`,
    `> 在投计划 ${runningCount}/${ACCOUNTS.length} 户`,
    '',
    `**合计**：消耗 **${money(totalCharge)} 元**｜激活 **${sum.act}**（${perCost(totalCharge, sum.act)} 元/个）｜付费 **${sum.pay}**`,
    `展示 ${sum.show}｜点击 ${sum.click}｜行为率 ${f2(actionRatio)}%`,
    deltaLine,
    '',
    ...rows.map((r, i) => lineOf(r, infos[i])),
    '',
    viewParts.join('｜'),
    kindParts.join('｜'),
    budgetLine ? `账户预算 ${budgetLine}` : '',
  ]
    .filter((l) => l !== '')
    .join('\n');

  log(`合计 消耗 ${money(totalCharge)} 激活 ${sum.act} 付费 ${sum.pay}｜在投 ${runningCount}/${ACCOUNTS.length}｜拉数 ${(pullMs / 1000).toFixed(1)}s`);
  const res = pushDingtalk(card);

  if (res.ok && !DRY) {
    allState[ymd] = {
      at: now.toISOString(),
      label: hhmm,
      charge: totalCharge,
      act: sum.act,
      pay: sum.pay,
      per: Object.fromEntries(rows.map((r) => [r.acc.tag, { charge: r.charge, act: r.act, pay: r.pay }])),
    };
    writeState(allState);
  } else if (!res.ok) {
    process.exitCode = 2;
  }
})().catch((e) => {
  console.error('[push-hourly] 失败：', e.message);
  process.exit(1);
});
