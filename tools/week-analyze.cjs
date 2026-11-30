/* eslint-disable */
/**
 * 上周（2026-11-23 ~ 11-29）汇报数据组装
 * 输入：.runtime/tmp/week/{overview.json,plan-*.json,labels.json,units.json}
 * 输出：.runtime/tmp/week/summary.json（供 gen-week-report.cjs 生成 xlsx / HTML）
 */
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', '.runtime', 'tmp', 'week');

const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf-8'));
const ov = read('overview.json');
const labels = read('labels.json');
const units = read('units.json');
const planFiles = fs.readdirSync(DIR).filter((f) => /^plan-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();

/* ---------- 1. 计划明细（按计划聚合一周） ---------- */
const planAgg = new Map();
const dayAgg = new Map(); // date -> {charge,show,bclick,act,pay}
for (const f of planFiles) {
  const date = f.slice(5, 15);
  for (const r of read(f)) {
    const key = `${r.advertiserId}|${r.campaignId}`;
    const o = planAgg.get(key) || {
      advertiserId: r.advertiserId, campaignId: String(r.campaignId),
      charge: 0, show: 0, aclick: 0, bclick: 0, act: 0, pay: 0, reg: 0, days: new Set(),
    };
    o.charge += Number(r.charge || 0);
    o.show += Number(r.show || 0);
    o.aclick += Number(r.aclick || 0);
    o.bclick += Number(r.bclick || 0);
    o.act += Number(r.activation || 0);
    o.pay += Number(r.payCount || 0);
    o.reg += Number(r.registerCount || 0);
    if (Number(r.charge) > 0 || Number(r.activation) > 0) o.days.add(date);
    planAgg.set(key, o);

    const d = dayAgg.get(date) || { charge: 0, show: 0, aclick: 0, bclick: 0, act: 0, pay: 0 };
    d.charge += Number(r.charge || 0);
    d.show += Number(r.show || 0);
    d.aclick += Number(r.aclick || 0);
    d.bclick += Number(r.bclick || 0);
    d.act += Number(r.activation || 0);
    d.pay += Number(r.payCount || 0);
    dayAgg.set(date, d);
  }
}

/* ---------- 2. 计划名解析 → 测试标签 ---------- */
const NAME_RE = /^PZ(\d{3})-([^-]+)-([^-]+)-([^-]+)-([^-]+)-(\d{4})(B)?$/;
function parseName(name) {
  const m = NAME_RE.exec(name || '');
  if (!m) return { strategy: '—', bidMode: '—', placement: '—', goal: '—', round: '—', ctrl: false };
  return {
    tag: m[1], strategy: m[2], bidMode: m[3], placement: m[4], goal: m[5],
    mmdd: m[6], ctrl: !!m[7],
    round: `11-${m[6].slice(2)}${m[7] ? 'B' : ''}`,
  };
}

/** 版位×目标桶（汇报口径，不带账户尾号/数字） */
function bucketOf(plan) {
  const { tag, placement, goal } = plan;
  if (tag === '618') return goal === '付费' ? '最大转化 · 付费' : '最大转化 · 激活';
  if (tag === '623') return '周期稳投（僵尸壳）';
  if (placement === '搜索') return goal === '付费' ? '搜索 · 付费' : '搜索 · 激活';
  if (placement === '人群包') return goal === '付费' ? '信息流·人群包 · 付费' : '信息流·人群包 · 激活';
  return goal === '付费' ? '信息流 · 付费' : '信息流 · 激活';
}

/** ages_range_v2 编码 → 可读区间：18/24/31 = 18–35；18…46 = 18–49；单档按官方分段 */
const AGE_SEG = { 18: '18-23', 24: '24-30', 31: '31-35', 36: '36-40', 41: '41-45', 46: '46-49', 50: '50-54', 55: '55-59', 60: '60-64', 65: '65-69', 70: '70-74', 75: '75+' };
function ageLabel(codes) {
  if (!codes || !codes.length) return '不限';
  if (codes.length === 1) return AGE_SEG[Number(codes[0])] || codes[0];
  const nums = codes.map(Number).sort((a, b) => a - b);
  const first = AGE_SEG[nums[0]] || '';
  const lastSeg = AGE_SEG[nums[nums.length - 1]] || '';
  const lo = first.split('-')[0];
  const hi = (lastSeg.split('-')[1] || lastSeg.replace('+', '')).replace('+', '');
  // 连续覆盖才写区间，否则原样列出
  const contiguous = nums.every((n, i) => i === 0 || n > nums[i - 1]);
  return contiguous ? `${lo}-${hi}` : nums.join('/');
}

const plans = [...planAgg.values()].map((o) => {
  const lb = labels[`${o.advertiserId}|${o.campaignId}`] || {};
  const un = units[`${o.advertiserId}|${o.campaignId}`] || {};
  const nm = parseName(lb.name);
  const bids = un.bids || [];
  return {
    advertiserId: o.advertiserId,
    account: o.advertiserId.slice(-3),
    campaignId: o.campaignId,
    name: lb.name || `（未命名 ${o.campaignId}）`,
    ...nm,
    bucket: bucketOf({ tag: nm.tag || o.advertiserId.slice(-3), placement: nm.placement, goal: nm.goal }),
    bidText: bids.length ? (bids.length === 1 ? String(bids[0]) : `${bids[0]}~${bids[bids.length - 1]}`) : (nm.bidMode === '最大转化' ? '最大转化' : '—'),
    bids,
    ageText: (un.ages || []).length === 1 ? ageLabel(un.ages[0].split('-')) : (un.ages || []).length > 1 ? '多组不同' : '不限',
    population: (un.population || []).length
      ? `${(un.population || []).length} 个包（尾号 ${String(un.population[0]).slice(-4)}）`
      : '—',
    unitCount: un.unitCount || 0,
    activeDays: o.days.size,
    dateRange: [...o.days].sort().length ? `${[...o.days].sort()[0].slice(5)}~${[...o.days].sort().pop().slice(5)}` : '—',
    charge: round(o.charge), show: o.show, aclick: o.aclick, bclick: o.bclick,
    act: o.act, pay: o.pay, reg: o.reg,
    ctr: o.aclick ? round((o.bclick / o.aclick) * 100, 2) : 0,
    cpa: o.act ? round(o.charge / o.act) : null,
    cpm: o.aclick ? round((o.charge / o.aclick) * 1000) : null,
  };
}).sort((a, b) => a.account.localeCompare(b.account) || b.charge - a.charge);

function round(n, d = 2) { const p = 10 ** d; return Math.round(n * p) / p; }
const sumBy = (arr, f) => arr.reduce((s, x) => s + Number(f(x) || 0), 0);

/* ---------- 2.5 补齐 11-23（计划级已过平台 7 天窗口） ----------
 * 11-23 全天只有 618 一户有消耗（账户级 365.02 / 激活 17 / 展示 16467 / 点击 1652），
 * 当天在投的是 11-23 建的 MCB 计划 12849726756，故按账户级数据还原到该计划行并标注。 */
const firstDayFallback = (() => {
  const d = ov.daily.find((x) => x.statDate === '2026-11-23');
  return d ? { charge: Number(d.charge), aclick: Number(d.show || 0), bclick: Number(d.bclick), act: Number(d.activation) } : null;
})();
if (firstDayFallback && firstDayFallback.charge > 0) {
  const hit = plans.find((p) => `${p.advertiserId}|${p.campaignId}` === '130483618|12849726756');
  if (hit) {
    hit.charge = round(hit.charge + firstDayFallback.charge);
    hit.aclick += firstDayFallback.aclick;
    hit.bclick += firstDayFallback.bclick;
    hit.act += firstDayFallback.act;
    hit.activeDays += 1;
    hit.dateRange = `11-23~${hit.dateRange.split('~').pop()}`;
    hit.reconciled = '11-23 按账户级还原（计划级报表已超出平台 7 天窗口）';
    hit.ctr = hit.aclick ? round((hit.bclick / hit.aclick) * 100, 2) : 0;
    hit.cpa = hit.act ? round(hit.charge / hit.act) : null;
    hit.cpm = hit.aclick ? round((hit.charge / hit.aclick) * 1000) : null;
  }
}

/* ---------- 3. 各视角聚合 ---------- */
function agg(rows) {
  const charge = sumBy(rows, (r) => r.charge);
  const aclick = sumBy(rows, (r) => r.aclick);
  const bclick = sumBy(rows, (r) => r.bclick);
  const act = sumBy(rows, (r) => r.act);
  const pay = sumBy(rows, (r) => r.pay);
  return {
    plans: rows.length, charge: round(charge), aclick, bclick, act, pay,
    ctr: aclick ? round((bclick / aclick) * 100, 2) : 0,
    cpa: act ? round(charge / act) : null,
    cpm: aclick ? round((charge / aclick) * 1000) : null,
    payCost: pay ? round(charge / pay) : null,
  };
}

const groupByKey = (keyFn) => {
  const m = new Map();
  for (const p of plans) {
    const k = keyFn(p);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return [...m.entries()].map(([k, rows]) => ({ key: k, ...agg(rows) })).sort((a, b) => b.charge - a.charge);
};

const byBucket = groupByKey((p) => p.bucket);
const byStrategy = groupByKey((p) => p.strategy);
const byRound = groupByKey((p) => p.round).sort((a, b) => a.key.localeCompare(b.key));
/** 出价档（只对激活目标可比；付费目标出价 200 档单列） */
const byBid = groupByKey((p) => `${p.goal}｜${p.bidText}`).sort((a, b) => b.charge - a.charge);

/* ---------- 4. 分日 & 分账户 ---------- */
const daily = ov.daily.map((d) => {
  return {
    statDate: d.statDate,
    charge: round(Number(d.charge)),
    aclick: Number(d.show || d.aclick || 0),
    bclick: Number(d.bclick),
    act: Number(d.activation),
    pay: Number(d.payCount),
    ctr: Number(d.show) ? round((Number(d.bclick) / Number(d.show)) * 100, 2) : 0,
    cpa: d.activation ? round(Number(d.charge) / Number(d.activation)) : null,
    cpm: Number(d.show) ? round((Number(d.charge) / Number(d.show)) * 1000) : null,
  };
});

const accountMeta = {
  '130483618': { name: '信息流 · 最大转化', tag: '618' },
  '130483619': { name: '信息流 · 激活', tag: '619' },
  '130483620': { name: '信息流 · 付费', tag: '620' },
  '130483621': { name: '搜索 · 激活', tag: '621' },
  '130483622': { name: '搜索 · 付费', tag: '622' },
  '130483623': { name: '周期稳投', tag: '623' },
};
const accounts = ov.accounts.map((a) => {
  const meta = accountMeta[a.advertiserId] || { name: a.accountName, tag: a.advertiserId.slice(-3) };
  const series = (ov.series[a.advertiserId] || []).map((s) => ({ d: s.statDate, charge: round(Number(s.charge)), act: Number(s.activation), pay: Number(s.payCount) }));
  return {
    tag: meta.tag, advertiserId: a.advertiserId, name: meta.name, fullName: a.accountName,
    charge: round(Number(a.charge)), aclick: Number(a.aclick), bclick: Number(a.bclick),
    act: Number(a.activation), pay: Number(a.payCount),
    ctr: a.aclick ? round((Number(a.bclick) / Number(a.aclick)) * 100, 2) : 0,
    cpa: a.activation ? round(Number(a.charge) / Number(a.activation)) : null,
    cpm: a.aclick ? round((Number(a.charge) / Number(a.aclick)) * 1000) : null,
    share: ov.totals.charge ? round((Number(a.charge) / ov.totals.charge) * 100, 1) : 0,
    series,
  };
});

/* 各账户每日消耗矩阵（曲线图用） */
const dates = daily.map((d) => d.statDate);
const accDailyMatrix = accounts.map((a) => ({
  tag: a.tag, name: a.name,
  values: dates.map((d) => (a.series.find((s) => s.d === d) || {}).charge || 0),
}));

/* 各桶每日消耗矩阵（版位×目标曲线） */
const bucketDaily = {};
for (const f of planFiles) {
  const date = f.slice(5, 15);
  for (const r of read(f)) {
    const lb = labels[`${r.advertiserId}|${r.campaignId}`] || {};
    const nm = parseName(lb.name);
    const bk = bucketOf({ tag: nm.tag || r.advertiserId.slice(-3), placement: nm.placement, goal: nm.goal });
    bucketDaily[bk] = bucketDaily[bk] || {};
    bucketDaily[bk][date] = round((bucketDaily[bk][date] || 0) + Number(r.charge || 0));
  }
}
// 11-23 计划级缺失，按账户级还原到「最大转化 · 激活」（见 2.5 段说明）
if (firstDayFallback && firstDayFallback.charge > 0) {
  bucketDaily['最大转化 · 激活'] = bucketDaily['最大转化 · 激活'] || {};
  bucketDaily['最大转化 · 激活']['2026-11-23'] = round(firstDayFallback.charge);
}

const summary = {
  range: { start: ov.range.startDate, end: ov.range.endDate },
  totals: {
    charge: round(Number(ov.totals.charge)),
    aclick: Number(ov.totals.aclick),
    bclick: Number(ov.totals.bclick),
    act: Number(ov.totals.activation),
    pay: Number(ov.totals.payCount),
    reg: Number(ov.totals.registerCount),
    ctr: round(Number(ov.totals.actionRatio) * 100, 2),
    cpa: ov.totals.activation ? round(Number(ov.totals.charge) / Number(ov.totals.activation)) : null,
    cpm: round(Number(ov.totals.impression1kCost)),
  },
  daily, accounts, accDailyMatrix, dates,
  byBucket, byStrategy, byRound, byBid,
  bucketDaily,
  plans: plans.map((p) => ({ ...p, charge: round(p.charge) })),
  planSum: round(sumBy(plans, (p) => p.charge)),
};

fs.writeFileSync(path.join(DIR, 'summary.json'), JSON.stringify(summary, null, 1), 'utf-8');

/* ---------- 打印核对 ---------- */
const f2 = (n) => (n == null ? '—' : Number(n).toFixed(2));
console.log('== 上周合计 ==');
console.log(`消耗 ${summary.totals.charge}｜展示 ${summary.totals.aclick}｜点击 ${summary.totals.bclick}｜CTR ${summary.totals.ctr}%｜激活 ${summary.totals.act}｜CPA ${summary.totals.cpa}｜付费 ${summary.totals.pay}｜CPM ${summary.totals.cpm}`);
console.log('计划级合计', summary.planSum, '（应与上方消耗一致）');
console.log('\n== 分日 ==');
for (const d of daily) console.log(`${d.statDate} 消耗 ${f2(d.charge)} 激活 ${d.act} CPA ${f2(d.cpa)} 展示 ${d.aclick} CTR ${d.ctr}%`);
console.log('\n== 版位×目标 ==');
for (const b of byBucket) console.log(`${b.key.padEnd(22)} 计划${String(b.plans).padStart(3)} 消耗 ${f2(b.charge).padStart(8)} 激活 ${String(b.act).padStart(3)} CPA ${f2(b.cpa)} 付费 ${b.pay}`);
console.log('\n== 素材策略 ==');
for (const b of byStrategy) console.log(`${b.key.padEnd(8)} 计划${String(b.plans).padStart(3)} 消耗 ${f2(b.charge).padStart(8)} 激活 ${String(b.act).padStart(3)} CPA ${f2(b.cpa)}`);
console.log('\n== 测试轮次 ==');
for (const b of byRound) console.log(`${b.key.padEnd(8)} 计划${String(b.plans).padStart(3)} 消耗 ${f2(b.charge).padStart(8)} 激活 ${String(b.act).padStart(3)} CPA ${f2(b.cpa)}`);
console.log('\n== 出价档 ==');
for (const b of byBid) console.log(`${b.key.padEnd(20)} 计划${String(b.plans).padStart(3)} 消耗 ${f2(b.charge).padStart(8)} 激活 ${String(b.act).padStart(3)} CPA ${f2(b.cpa)} 付费 ${b.pay}`);
