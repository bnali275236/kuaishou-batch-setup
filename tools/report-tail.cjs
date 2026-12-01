/* eslint-disable */
/**
 * 取 11-30 / 12-01 两天的计划级明细（按计划名归类到批次），供复盘文档使用。
 * 数据源：.runtime/tmp/week/plan-<date>.json（week-collect 已采集）+ labels.json（计划名）
 * 用法：node tools/report-tail.cjs
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '.runtime', 'tmp', 'week');
const labels = JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8'));

const dates = ['2026-11-30', '2026-12-01'];
const out = {};

for (const date of dates) {
  const file = path.join(DIR, `plan-${date}.json`);
  if (!fs.existsSync(file)) continue;
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  const plans = rows
    .filter((r) => r.campaignId && Number(r.charge || 0) > 0)
    .map((r) => ({
      advertiserId: r.advertiserId,
      campaignId: String(r.campaignId),
      name: labels[`${r.advertiserId}|${r.campaignId}`]?.name || `未知-${r.campaignId}`,
      charge: Number(r.charge || 0),
      imp: Number(r.aclick || 0),
      click: Number(r.bclick || 0),
      act: Number(r.activation || 0),
      pay: Number(r.payCount || 0),
    }));

  const sum = (arr, k) => arr.reduce((a, b) => a + (b[k] || 0), 0);
  const round = (n, d = 2) => Number(n.toFixed(d));

  // 按「批次」归并：计划名尾部 -1130 / -1130M / -1201
  const batched = {};
  for (const p of plans) {
    const m = /-(11\d{2}|12\d{2})(M)?(?:-\d+)?$/.exec(p.name);
    const key = m ? `${m[1]}${m[2] || ''}` : '其他';
    (batched[key] ||= []).push(p);
  }

  out[date] = {
    total: {
      charge: round(sum(plans, 'charge')),
      imp: sum(plans, 'imp'),
      click: sum(plans, 'click'),
      act: sum(plans, 'act'),
      pay: sum(plans, 'pay'),
    },
    batches: Object.entries(batched).map(([k, arr]) => ({
      batch: k,
      plans: arr.length,
      charge: round(sum(arr, 'charge')),
      imp: sum(arr, 'imp'),
      click: sum(arr, 'click'),
      act: sum(arr, 'act'),
      actCost: sum(arr, 'act') ? round(sum(arr, 'charge') / sum(arr, 'act')) : null,
      detail: arr.map((a) => ({
        acc: a.advertiserId.slice(-3),
        name: a.name,
        charge: round(a.charge),
        imp: a.imp,
        click: a.click,
        act: a.act,
      })),
    })),
  };
}

fs.writeFileSync(path.join(DIR, 'tail.json'), JSON.stringify(out, null, 1), 'utf8');
for (const [date, d] of Object.entries(out)) {
  console.log(`\n=== ${date} 合计：消耗 ${d.total.charge} / 曝光 ${d.total.imp} / 点击 ${d.total.click} / 注册 ${d.total.act} / 付费 ${d.total.pay}`);
  for (const b of d.batches) {
    console.log(`  [${b.batch}] 计划 ${b.plans} 个 · 消耗 ${b.charge} · 曝光 ${b.imp} · 点击 ${b.click} · 注册 ${b.act} · 注册成本 ${b.actCost ?? '—'}`);
    for (const x of b.detail) console.log(`      ${x.acc} ${x.name} 花${x.charge} 曝${x.imp} 点${x.click} 注${x.act}`);
  }
}
