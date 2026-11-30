/* eslint-disable */
/**
 * 上周数据采集（汇报用）：把 2026-11-23 ~ 11-29 的账户级 + 计划级报表拉到本地缓存
 * 用法：node tools/week-collect.cjs [--start=2026-11-23] [--end=2026-11-29]
 * 输出：.runtime/tmp/week/overview.json、plan-<date>.json
 * 说明：计划级走实时接口，只能覆盖近 7 天；更早日期会如实跳过（由账户级兜底）。
 */
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:7801';
const OUT = path.join(__dirname, '..', '.runtime', 'tmp', 'week');
const argv = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const START = argv('start', '2026-11-23');
const END = argv('end', '2026-11-29');
const ACCOUNTS = ['130483618', '130483619', '130483620', '130483621', '130483622', '130483623'];

async function api(url, body) {
  const res = await fetch(BASE + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(String(j.message).slice(0, 200));
  return j;
}

function days(start, end) {
  const out = [];
  const d = new Date(start + 'T00:00:00');
  const e = new Date(end + 'T00:00:00');
  while (d <= e) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`采集 ${START} ~ ${END}`);

  const ov = await api('/api/report/overview', {
    advertiserIds: ACCOUNTS, startDate: START, endDate: END, granularity: 'DAILY',
  });
  fs.writeFileSync(path.join(OUT, 'overview.json'), JSON.stringify(ov, null, 1), 'utf-8');
  console.log(`overview: 消耗 ${ov.totals.charge}、激活 ${ov.totals.activation}、付费 ${ov.totals.payCount}`);

  for (const date of days(START, END)) {
    const all = [];
    for (const adv of ACCOUNTS) {
      try {
        const r = await api('/api/report/level/campaign', {
          advertiserId: adv, startDate: date, endDate: date, page: 1, pageSize: 500,
        });
        for (const row of r.rows || []) all.push({ ...row, advertiserId: adv });
      } catch (e) {
        console.log(`  ${date} ${adv} 跳过：${e.message}`);
      }
    }
    fs.writeFileSync(path.join(OUT, `plan-${date}.json`), JSON.stringify(all, null, 1), 'utf-8');
    const sum = all.reduce((s, r) => s + Number(r.charge || 0), 0);
    console.log(`  ${date}: ${all.length} 计划行，消耗合计 ${sum.toFixed(2)}`);
  }
  console.log('完成 →', OUT);
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
