/* eslint-disable */
/**
 * 1123-1129 信息流投放数据分析（钉钉表格版）
 * 口径（用户 2026-11-30 指定）：
 *   平台「激活」= 报表「注册量」；行为数 = 点击数；付费数据（充值/下单）由用户提供（paid.json）
 * 指标：消耗、曝光量、千展成本、点击数、点击率、点击-注册转化率、注册量、注册成本、充值次数、单次充值成本、订单数、订单成本
 * 输出：summary2.json + csv/*.csv（供 dws sheet csv-put 写入钉钉表格）
 */
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', '.runtime', 'tmp', 'week');
const CSV_DIR = path.join(DIR, 'csv');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf-8'));

const ov = read('overview.json');
const labels = read('labels.json');
const units = read('units.json');
const paid = read('paid.json');
const cre = read('creatives.json');

const planFiles = fs.readdirSync(DIR).filter((f) => /^plan-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
const D = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/* ---------- 计划元信息 ---------- */
const NAME_RE = /^PZ(\d{3})-([^-]+)-([^-]+)-([^-]+)-([^-]+)-(\d{4})(B)?$/;
const POP_NAME = {
  177009825: '三角洲网红（3,969.8 万）',
  177009874: '电竞俱乐部粉丝人群（3,631.7 万）',
  176932660: '盼之电竞-射击竞技+陪玩护航+潜在付费（2,209.5 万）',
  4030006: '非目标用户人群包（1.69 亿）',
};
function planMeta(adv, campaignId) {
  const lb = labels[`${adv}|${campaignId}`] || {};
  const nm = NAME_RE.exec(lb.name || '') || [];
  const un = units[`${adv}|${campaignId}`] || {};
  const tag = nm[1] || String(adv).slice(-3);
  const placement = nm[4] || '';
  const goal = nm[5] || '';
  const pops = un.population || [];
  return {
    name: lb.name || '',
    round: nm[6] ? `11-${nm[6].slice(2)}${nm[7] ? 'B' : ''}` : '—',
    target: goal === '付费' ? '付费' : '注册',
    channel: placement === '搜索' ? '搜索' : '信息流',
    population: pops.length ? pops.map((p) => p.split('+').map((x) => POP_NAME[x] || x).join(' + ')).join(' / ') : '',
  };
}

/* ---------- 指标计算 ---------- */
const ZERO = { charge: 0, show: 0, click: 0, reg: 0 };
function metrics(acc, extra = {}) {
  const { charge, show, click, reg } = acc;
  const recharge = extra.recharge;
  const orders = extra.orders;
  return {
    charge: D(charge),
    show: Math.round(show),
    cpm: show ? D((charge / show) * 1000) : null,
    click: Math.round(click),
    ctr: show ? D((click / show) * 100) : null,
    cvr: click ? D((reg / click) * 100, 2) : null,
    reg: Math.round(reg),
    regCost: reg ? D(charge / reg) : null,
    recharge: recharge == null ? null : recharge,
    rechargeCost: recharge ? D(charge / recharge) : null,
    orders: orders == null ? null : orders,
    orderCost: orders ? D(charge / orders) : null,
  };
}
const addTo = (k, r) => {
  k.charge += Number(r.charge || 0);
  k.show += Number(r.aclick || r.show || 0);
  k.click += Number(r.bclick || 0);
  k.reg += Number(r.activation ?? r.act ?? 0);
};

/* ---------- 1. 分日（账户级定稿） ---------- */
const dailyRows = ov.daily.map((d) => {
  const p = paid.daily[d.statDate] || {};
  return {
    label: d.statDate.slice(5),
    ...metrics({ charge: d.charge, show: d.show, click: d.bclick, reg: d.activation }, { recharge: p.recharge ?? 0, orders: p.orders ?? 0 }),
  };
});
const sumDaily = ov.daily.reduce((s, d) => { addTo(s, d); return s; }, { ...ZERO });
const totalPaid = { recharge: 3, orders: 1 };

/* ---------- 2. 素材类型（创意名 → 类型） ---------- */
function materialType(name) {
  if (!name) return '其他';
  if (name.includes('品牌背书')) return '品牌背书';
  if (name.includes('美女陪玩')) return '美女陪玩';
  if (name.includes('活动')) return '活动';
  if (name.includes('AI真人口播')) return 'AI真人口播';
  if (name.includes('AIGC')) return 'AIGC';
  if (name.includes('硬广')) return '服务硬广';
  if (name.includes('混剪')) return '混剪';
  return '其他';
}
const matMap = new Map();
for (const r of cre.rows) {
  const name = cre.labels[`${r.adv}|${r.creativeId}`] || '';
  const t = materialType(name);
  const k = matMap.get(t) || { ...ZERO, creatives: new Set() };
  addTo(k, r);
  if (r.charge > 0) k.creatives.add(r.creativeId);
  matMap.set(t, k);
}
const materialRows = [...matMap.entries()]
  .map(([t, k]) => ({ label: t, creatives: k.creatives.size, ...metrics(k) }))
  .sort((a, b) => b.charge - a.charge);
// 11-23 无创意明细，按账户级单列占位（保证与总表可对账）
const firstDay = ov.daily.find((d) => d.statDate === '2026-11-23');
if (firstDay && Number(firstDay.charge) > 0) {
  materialRows.push({
    label: '11-23（无创意明细）',
    creatives: 0,
    ...metrics({ charge: firstDay.charge, show: firstDay.show, click: firstDay.bclick, reg: firstDay.activation }),
  });
}

/* ---------- 3. 投放目标 × 投放版位 ---------- */
const bucketMap = new Map();
const roundMap = new Map();
const popMap = new Map();
for (const f of planFiles) {
  const date = f.slice(5, 15);
  for (const r of read(f)) {
    const meta = planMeta(r.advertiserId, r.campaignId);
    const key = `${meta.channel} · ${meta.target}`;
    for (const [m, k] of [[bucketMap, key], [roundMap, meta.round], [popMap, meta.population || '通投（未定向人群包）']]) {
      const acc = m.get(k) || { ...ZERO, plans: new Set() };
      addTo(acc, r);
      acc.plans.add(`${r.advertiserId}|${r.campaignId}`);
      m.set(k, acc);
    }
    if (!popMap.has(meta.population || '通投（未定向人群包）')) {
      popMap.set(meta.population || '通投（未定向人群包）', { ...ZERO, plans: new Set() });
    }
  }
}
// 11-23 计划级缺失：归入 信息流·注册 / 轮次 11-23 / 通投
if (firstDay && Number(firstDay.charge) > 0) {
  const firstDayAcc = { charge: Number(firstDay.charge), show: Number(firstDay.show), click: Number(firstDay.bclick), reg: Number(firstDay.activation) };
  const bk = bucketMap.get('信息流 · 注册') || { ...ZERO, plans: new Set() };
  addTo(bk, firstDayAcc);
  bucketMap.set('信息流 · 注册', bk);
  const rk = roundMap.get('11-23') || { ...ZERO, plans: new Set() };
  addTo(rk, firstDayAcc);
  roundMap.set('11-23', rk);
  const pk = popMap.get('通投（未定向人群包）') || { ...ZERO, plans: new Set() };
  addTo(pk, firstDayAcc);
  popMap.set('通投（未定向人群包）', pk);
}

const ORDER = ['信息流 · 注册', '信息流 · 付费', '搜索 · 注册', '搜索 · 付费'];
const bucketRows = ORDER.filter((k) => bucketMap.has(k)).map((k) => {
  const acc = bucketMap.get(k);
  const p = paid.byBucket[k] || {};
  const [channel, target] = k.split(' · ');
  return { label: k, channel, target, plans: acc.plans.size, ...metrics(acc, { recharge: p.recharge ?? 0, orders: p.orders ?? 0 }) };
});

/* ---------- 4. 人群包 ---------- */
const popRows = [...popMap.entries()]
  .map(([k, acc]) => ({ label: k, plans: acc.plans.size, ...metrics(acc) }))
  .filter((r) => r.charge > 0)
  .sort((a, b) => b.charge - a.charge);

/* ---------- 5. 测试轮次 ---------- */
const ROUND_NOTE = {
  '11-23': '618 最大转化（MCB）计划首投，新素材',
  '11-24': '六户首轮全量搭建：全素材 / 低成本素材 × 信息流·搜索 × 注册·付费',
  '11-25': '全素材加量，部分计划叠加人群包',
  '11-26': '四户重搭：人群包定向 + 搜索词，19:50–23:58 投放',
  '11-26B': '对照组：不投人群包 + 年龄 18–35',
  '11-27': '阶梯出价 4–8 元 / 双人群包 / 活动与美女陪玩素材 / 搜索高低出价',
  '11-28': '全素材铺量：信息流注册 5 元 + 年龄 50 内；信息流付费 200 元 + 三角洲网红人群包',
};
const roundRows = [...roundMap.entries()]
  .map(([k, acc]) => ({ label: k, note: ROUND_NOTE[k] || '', plans: acc.plans.size, ...metrics(acc) }))
  .sort((a, b) => a.label.localeCompare(b.label));

const summary = {
  range: { start: ov.range.startDate, end: ov.range.endDate },
  totals: metrics(sumDaily, totalPaid),
  daily: dailyRows,
  material: materialRows,
  bucket: bucketRows,
  population: popRows,
  round: roundRows,
};
fs.writeFileSync(path.join(DIR, 'summary2.json'), JSON.stringify(summary, null, 1), 'utf-8');

/* ---------- CSV 导出 ---------- */
fs.mkdirSync(CSV_DIR, { recursive: true });
const fmt = (v) => (v == null ? '—' : typeof v === 'number' ? String(v) : v);
const esc = (v) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const writeCsv = (file, head, rows) => {
  const lines = [head.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  fs.writeFileSync(path.join(CSV_DIR, file), lines.join('\r\n') + '\r\n', 'utf-8');
  console.log(`  ${file}: ${rows.length} 行`);
};

const FULL_HEAD = ['消耗（元）', '曝光量', '千展成本（元）', '点击数', '点击率', '点击-注册转化率', '注册量', '注册成本（元）', '充值次数', '单次充值成本（元）', '订单数', '订单成本（元）'];
const LITE_HEAD = ['消耗（元）', '曝光量', '千展成本（元）', '点击数', '点击率', '点击-注册转化率', '注册量', '注册成本（元）'];
// 比率按小数写入，钉钉侧用 number-format 0.00% 呈现，保证可计算
const RATE = (v) => (v == null ? null : D(v / 100, 5));
const FULL = (r) => [r.charge, r.show, fmt(r.cpm), r.click, fmt(RATE(r.ctr)), fmt(RATE(r.cvr)), r.reg, fmt(r.regCost), fmt(r.recharge), fmt(r.rechargeCost), fmt(r.orders), fmt(r.orderCost)];
const LITE = (r) => [r.charge, r.show, fmt(r.cpm), r.click, fmt(RATE(r.ctr)), fmt(RATE(r.cvr)), r.reg, fmt(r.regCost)];

console.log('导出 CSV');
const totalLite = { ...summary.totals };
writeCsv('1-总数据.csv', ['日期', ...FULL_HEAD], [...summary.daily.map((r) => [r.label, ...FULL(r)]), ['合计', ...FULL(summary.totals)]]);
// 素材类型合计（不含 11-23 占位行，占位行本身即账户级合计的一部分）
const matSum = summary.material.reduce(
  (s, r) => ({ charge: s.charge + r.charge, show: s.show + r.show, click: s.click + r.click, reg: s.reg + r.reg }), { charge: 0, show: 0, click: 0, reg: 0 },
);
writeCsv('2-分素材类型.csv', ['素材类型', ...LITE_HEAD], [
  ...summary.material.map((r) => [r.label, ...LITE(r)]),
  ['合计', ...LITE(metrics(matSum))],
]);
writeCsv('3-投放目标版位.csv', ['投放目标', '投放版位', ...FULL_HEAD], [...summary.bucket.map((r) => [r.target, r.channel, ...FULL(r)]), ['合计', '', ...FULL(summary.totals)]]);
writeCsv('4-人群包.csv', ['人群包', '计划数', ...LITE_HEAD], [
  ...summary.population.map((r) => [r.label, r.plans, ...LITE(r)]),
  ['合计', summary.population.reduce((s, r) => s + r.plans, 0), ...LITE(metrics(matSum))],
]);
writeCsv('5-测试轮次.csv', ['搭建批次', '批次内容', ...LITE_HEAD], [
  ...summary.round.map((r) => [r.label, r.note, ...LITE(r)]),
  ['合计', '', ...LITE(metrics(matSum))],
]);

/* ---------- 核对打印 ---------- */
const f2 = (n) => (n == null ? '—' : Number(n).toFixed(2));
console.log('\n== 汇总 ==', JSON.stringify(summary.totals));
console.log('\n== 分日 ==');
dailyRows.forEach((r) => console.log(`${r.label} 消耗 ${f2(r.charge)} 曝光 ${r.show} 点击 ${r.click} 注册 ${r.reg} 注册成本 ${f2(r.regCost)} 充值 ${r.recharge} 订单 ${r.orders}`));
console.log('\n== 素材类型 ==');
materialRows.forEach((r) => console.log(`${r.label.padEnd(16)} ${String(r.creatives).padStart(3)} 创意 消耗 ${f2(r.charge).padStart(9)} 注册 ${String(r.reg).padStart(4)} 注册成本 ${f2(r.regCost)}`));
console.log('\n== 目标×版位 ==');
bucketRows.forEach((r) => console.log(`${r.label.padEnd(14)} 计划${String(r.plans).padStart(3)} 消耗 ${f2(r.charge).padStart(9)} 注册 ${String(r.reg).padStart(4)} 注册成本 ${f2(r.regCost)} 充值 ${r.recharge} 订单 ${r.orders}`));
console.log('\n== 人群包 ==');
popRows.forEach((r) => console.log(`${r.label.padEnd(46)} 计划${String(r.plans).padStart(3)} 消耗 ${f2(r.charge).padStart(9)} 注册 ${String(r.reg).padStart(4)} 注册成本 ${f2(r.regCost)}`));
console.log('\n== 测试轮次 ==');
roundRows.forEach((r) => console.log(`${r.label.padEnd(8)} 计划${String(r.plans).padStart(3)} 消耗 ${f2(r.charge).padStart(9)} 注册 ${String(r.reg).padStart(4)} 注册成本 ${f2(r.regCost)}`));
