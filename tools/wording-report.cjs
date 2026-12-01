#!/usr/bin/env node
/**
 * 广告语赛马查询：按「广告语」拆消耗 / 注册 / 注册成本。
 *
 * 数据来源：本地 CreativeAttribute.description（创建时冻结的入参）
 *          + 平台创意级报表（join creative_id）。
 * 平台不回读广告语，所以这份本地表是唯一口径 —— 见 tools/backfill-wording.cjs。
 *
 * 用法：
 *   node tools/wording-report.cjs --date=2026-11-30
 *   node tools/wording-report.cjs --start=2026-11-24 --end=2026-11-30
 *   node tools/wording-report.cjs --date=2026-11-30 --accounts=619,620
 *   node tools/wording-report.cjs --date=2026-11-30 --by=unit
 */
const ARGS = process.argv.slice(2);
const val = (k, d = null) => {
  const hit = ARGS.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};

const BASE = process.env.WKBD_BASE || 'http://127.0.0.1:7801';
const ACC = {
  '618': '130483618',
  '619': '130483619',
  '620': '130483620',
  '621': '130483621',
  '622': '130483622',
  '623': '130483623',
};
const ALIAS = { '386': '124276386', '387': '124276387' };

const today = new Date().toISOString().slice(0, 10);
const date = val('date');
const start = val('start', date || today);
const end = val('end', date || today);
const by = val('by', 'description');

const rawAcc = (val('accounts') || '619,620,621,622').split(',').map((s) => s.trim()).filter(Boolean);
const advertiserIds = rawAcc.map((a) => ACC[a] || ALIAS[a] || a).join(',');

const fmt = (v, d = 2) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(d));

(async () => {
  const url = `${BASE}/api/report/creative-attrs?advertiserIds=${advertiserIds}&startDate=${start}&endDate=${end}&groupBy=${by}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`接口 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  const rows = (json.ranked || json.rows || []).filter((r) => Number(r.charge) > 0 || Number(r.activation) > 0);

  const label = start === end ? start : `${start} ~ ${end}`;
  const title = by === 'description' ? '广告语' : by === 'tag' ? '创意标签' : by === 'category' ? '创意分类' : by;

  console.log(`\n${label} · 按${title}拆数（${rawAcc.join('/')}）\n`);
  if (!rows.length) {
    console.log('该区间没有产生消耗的创意。');
    return;
  }
  const head = `${'消耗'.padStart(10)}  ${'注册'.padStart(6)}  ${'注册成本'.padStart(8)}  ${'创意数'.padStart(6)}  ${title}`;
  console.log(head);
  console.log('-'.repeat(Math.min(100, head.length + 30)));
  let sumC = 0;
  let sumA = 0;
  for (const r of rows) {
    sumC += Number(r.charge || 0);
    sumA += Number(r.activation || 0);
    console.log(
      `${fmt(r.charge).padStart(10)}  ${String(r.activation ?? 0).padStart(6)}  ${fmt(r.actCost).padStart(8)}  ${String(r.creatives ?? '').padStart(6)}  ${r.key}`,
    );
  }
  console.log('-'.repeat(Math.min(100, head.length + 30)));
  console.log(
    `${fmt(sumC).padStart(10)}  ${String(sumA).padStart(6)}  ${fmt(sumA ? sumC / sumA : null).padStart(8)}  ${''.padStart(6)}  合计`,
  );
  console.log(
    `\n（消耗含未匹配到文案的创意时会与账户合计有差；未匹配通常是手工在后台建的创意）`,
  );
})().catch((e) => {
  console.error('失败：', e.message);
  process.exit(1);
});
