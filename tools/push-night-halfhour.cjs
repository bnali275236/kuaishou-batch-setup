/* eslint-disable */
/**
 * 四户夜间半小时播报（钉钉私群）
 *
 * 用途：19:50 开启 -1126 计划后，每 30 分钟推一次当天实时数据。
 * 覆盖：619 信息流·激活 / 620 信息流·付费 / 621 搜索·激活 / 622 搜索·付费
 *
 * 数据口径（与日报表一致）：
 *   消耗 = charge，展示 = aclick（信息流素材曝光；overview 的 show 同值），
 *   行为率 = bclick / aclick，激活 = activation，付费 = payCount。
 *   分户用 accounts[]，合计用 totals。
 *
 * 增量：上次播报快照存 .runtime/push-night-state.json，卡片里给出「环比上次」。
 *
 * 用法：
 *   node tools/push-night-halfhour.cjs                 # 正常推送
 *   node tools/push-night-halfhour.cjs --dry           # 只打印不推送
 *   node tools/push-night-halfhour.cjs --label=20:30   # 覆盖标题时间（定时任务用）
 *   node tools/push-night-halfhour.cjs --date=2026-11-26
 *   node tools/push-night-halfhour.cjs --quiet         # 只输出摘要，卡片仍推送
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'monitor.config.json'), 'utf-8'));
const API = CFG.api;
const DRY = process.argv.includes('--dry');
const QUIET = process.argv.includes('--quiet');
const STATE_PATH = path.join(ROOT, '.runtime', 'push-night-state.json');

const DWS_JS =
  process.env.DWS_JS ||
  path.join(
    process.env.USERPROFILE || process.env.HOME || '',
    '.workbuddy/binaries/node/cli-connector-packages/node_modules/dingtalk-workspace-cli/bin/dws.js',
  );

const ACCOUNTS = [
  { id: '130483619', tag: '619', label: '信息流·激活', kind: 'act' },
  { id: '130483620', tag: '620', label: '信息流·付费', kind: 'pay' },
  { id: '130483621', tag: '621', label: '搜索·激活', kind: 'act' },
  { id: '130483622', tag: '622', label: '搜索·付费', kind: 'pay' },
];
const PLAN_SUFFIX = process.argv.find((a) => a.startsWith('--suffix='))?.split('=')[1] || '-1126';
const OPEN_AT = '19:50';
const CLOSE_AT = '23:58';

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const dateArg = (process.argv.find((a) => a.startsWith('--date=')) || '').split('=')[1];
const ymd = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : todayStr;
const labelArg = (process.argv.find((a) => a.startsWith('--label=')) || '').split('=')[1];
const hhmm = labelArg || `${pad(now.getHours())}:${pad(now.getMinutes())}`;

const log = (m) => console.log(`[${hhmm}] ${m}`);
const f2 = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : (Math.round(Number(n) * 100) / 100).toFixed(2));
const money = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : f2(n));
const perCost = (c, n) => (Number(n) > 0 ? f2(Number(c) / Number(n)) : '—');
const int0 = (n) => Number(n || 0);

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
  } catch (e) {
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

/** 读每户当天计划的状态与预算（失败降级返回 null，不影响播报）
 *  同一天可能有主计划 -1126 与对照组 -1126B，两者都算「当批」，用后缀正则一起匹配 */
async function planStatus(acc) {
  try {
    const list = await api('/api/manage/structure', { advertiserId: acc.id, level: 'campaign' }, 45000);
    const arr = Array.isArray(list) ? list : list.rows || [];
    const re = new RegExp(`-${PLAN_SUFFIX.replace(/^-/, '')}[A-Z]?$`);
    const mine = arr.filter((p) => re.test(String(p.campaignName || p.name || '')));
    if (!mine.length) return { found: false, running: 0, total: 0, budget: null };
    const running = mine.filter((p) => Number(p.putStatus) === 1).length;
    const budget = mine.map((p) => Number(p.dayBudgetYuan ?? 0));
    return {
      found: true,
      running,
      total: mine.length,
      budget: budget.every((b) => b === 0) ? '不限' : `${budget.join('+')} 元`,
    };
  } catch (e) {
    log(`${acc.tag} 计划状态读取失败：${String(e.message).slice(0, 90)}`);
    return null;
  }
}

(async () => {
  const ids = ACCOUNTS.map((a) => a.id);
  const ov = await api('/api/report/overview', {
    advertiserIds: ids,
    startDate: ymd,
    endDate: ymd,
    granularity: 'DAILY',
  });
  const totals = ov.totals || {};
  const byId = new Map((ov.accounts || []).map((a) => [String(a.advertiserId), a]));

  const seen = (a) => {
    const r = byId.get(a.id) || {};
    return {
      charge: Number(r.charge || 0),
      show: Number(r.show || 0),
      click: Number(r.bclick || 0),
      act: Number(r.activation || 0),
      pay: Number(r.payCount || 0),
    };
  };

  const rows = ACCOUNTS.map((a) => ({ acc: a, ...seen(a) }));
  const sum = rows.reduce(
    (s, r) => ({ charge: s.charge + r.charge, show: s.show + r.show, click: s.click + r.click, act: s.act + r.act, pay: s.pay + r.pay }),
    { charge: 0, show: 0, click: 0, act: 0, pay: 0 },
  );
  const totalCharge = totals.charge != null ? Number(totals.charge) : sum.charge;

  // 上次快照 → 半小时增量
  const allState = readState();
  const prev = allState[ymd] || null;
  let deltaLine = '本次为首条播报（此后每半小时给出环比增量）';
  if (prev && prev.rows) {
    const dCharge = totalCharge - Number(prev.charge || 0);
    const dAct = sum.act - Number(prev.act || 0);
    const dPay = sum.pay - Number(prev.pay || 0);
    const mins = Math.max(1, Math.round((now.getTime() - new Date(prev.at).getTime()) / 60000));
    deltaLine = `环比上次（${prev.label || '—'}，${mins} 分钟）：消耗 **${dCharge >= 0 ? '+' : ''}${money(dCharge)} 元**｜激活 ${dAct >= 0 ? '+' : ''}${dAct}｜付费 ${dPay >= 0 ? '+' : ''}${dPay}`;
  }

  // 计划态（并发，失败不阻断）
  const statuses = await Promise.all(ACCOUNTS.map((a) => planStatus(a)));

  const lineOf = (r, st) => {
    const a = r.acc;
    const parts = [`**${a.tag} ${a.label}**：消耗 ${money(r.charge)}`];
    parts.push(`激活 ${r.act}（${perCost(r.charge, r.act)}）`);
    if (a.kind === 'pay' || r.pay > 0) parts.push(`付费 ${r.pay}`);
    if (st && !st.found) parts.push(`⚠️ 未找到 ${PLAN_SUFFIX} 计划`);
    else if (st && st.running === 0) parts.push('⚠️ 计划未在投');
    return '- ' + parts.join('｜');
  };

  const runningCount = statuses.filter((s) => s && s.running > 0).length;
  const budgetText = statuses
    .map((s, i) => (s && s.budget ? `${ACCOUNTS[i].tag}:${s.budget}` : null))
    .filter(Boolean)
    .join(' / ');
  const actionRatio = sum.show > 0 ? (sum.click / sum.show) * 100 : 0;

  const viewOf = (a) => (a.label.startsWith('信息流') ? '信息流' : '搜索');
  const groupAgg = (pred) => rows.filter((r) => pred(r.acc)).reduce((s, r) => ({ charge: s.charge + r.charge, act: s.act + r.act, pay: s.pay + r.pay }), { charge: 0, act: 0, pay: 0 });
  const infoAgg = groupAgg((a) => viewOf(a) === '信息流');
  const searchAgg = groupAgg((a) => viewOf(a) === '搜索');
  const actAgg = groupAgg((a) => a.kind === 'act');
  const payAgg = groupAgg((a) => a.kind === 'pay');

  const card = [
    `### 1126 四户投放播报（${hhmm}）`,
    `> 时段 ${OPEN_AT} 开启 → ${CLOSE_AT} 关闭｜出价 激活 15 / 付费 200｜在投计划 ${runningCount}/${ACCOUNTS.length} 户`,
    '',
    `**合计**：消耗 **${money(totalCharge)} 元**｜激活 **${sum.act}**（${perCost(totalCharge, sum.act)} 元/个）｜付费 **${sum.pay}**`,
    `展示 ${sum.show}｜点击 ${sum.click}｜行为率 ${f2(actionRatio)}%`,
    deltaLine,
    '',
    ...rows.map((r, i) => lineOf(r, statuses[i])),
    '',
    `信息流 ${money(infoAgg.charge)}（激活 ${infoAgg.act} / ${perCost(infoAgg.charge, infoAgg.act)}）｜搜索 ${money(searchAgg.charge)}（激活 ${searchAgg.act} / ${perCost(searchAgg.charge, searchAgg.act)}）`,
    `激活户 ${money(actAgg.charge)}（激活 ${actAgg.act} / ${perCost(actAgg.charge, actAgg.act)}）｜付费户 ${money(payAgg.charge)}（激活 ${payAgg.act} / ${perCost(payAgg.charge, payAgg.act)}，付费 ${payAgg.pay}）`,
    budgetText ? `计划预算 ${budgetText}｜账户预算 ${CFG.dailyBudgetYuan || '—'} 元` : `账户预算 ${CFG.dailyBudgetYuan || '—'} 元`,
  ].join('\n');

  log(`合计 消耗 ${money(totalCharge)} 激活 ${sum.act} 付费 ${sum.pay}｜在投 ${runningCount}/${ACCOUNTS.length}`);
  const res = pushDingtalk(card);

  // 真实推送成功后才记快照（dry 不写，避免污染增量的基点）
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
  } else {
    process.exitCode = 2;
  }
})().catch((e) => {
  console.error('[push-night] 失败：', e.message);
  process.exit(1);
});
