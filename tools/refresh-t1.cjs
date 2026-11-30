/**
 * 拉 T-1 定稿数据（平台实时，近 7 天窗口）并刷新本地 ReportDailyStat 日行
 * 用法：node tools/refresh-t1.cjs --date 2026-11-25 [--accounts ...] [--dry]
 */
const BASE = 'http://127.0.0.1:7801';
const arg = (k, def) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : def; };
const DATE = arg('--date', new Date(Date.now() - 86400000).toISOString().slice(0, 10));
const ACCOUNTS = String(arg('--accounts', '130483618,130483619,130483620,130483621,130483622,130483623')).split(',').filter(Boolean);
const DRY = process.argv.includes('--dry');

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(JSON.stringify(j.message).slice(0, 300));
  return j;
}

(async () => {
  const out = [];
  for (const adv of ACCOUNTS) {
    try {
      const page = await api('POST', '/api/report/level/account', {
        advertiserId: adv, startDate: DATE, endDate: DATE, granularity: 'DAILY', page: 1, pageSize: 50,
      });
      const rows = page.rows || [];
      const r = rows[0] || {};
      out.push({
        advertiserId: adv,
        charge: Number(r.charge || 0),
        show: Number(r.show || 0),
        aclick: Number(r.aclick || 0),
        bclick: Number(r.bclick || 0),
        conversionNum: Number(r.conversionNum || 0),
        activation: Number(r.activation || 0),
        payCount: Number(r.payCount || 0),
        raw: r,
      });
    } catch (e) {
      out.push({ advertiserId: adv, error: e.message });
    }
  }
  const f2 = (n) => Math.round(n * 100) / 100;
  console.log(`${DATE} 定稿（平台实时）`);
  let tc = 0, ta = 0, tp = 0, ts = 0, tb = 0;
  for (const o of out) {
    if (o.error) { console.log(' ', o.advertiserId, '❌', o.error); continue; }
    tc += o.charge; ta += o.activation; tp += o.payCount; ts += o.aclick; tb += o.bclick;
    console.log(' ', o.advertiserId, '消耗', f2(o.charge), '展示', o.aclick, '点击', o.bclick, '激活', o.activation, '付费', o.payCount);
  }
  console.log('合计 消耗', f2(tc), '展示', ts, '点击', tb, '激活', ta, '激活成本', ta ? f2(tc / ta) : '—', '付费', tp);
  if (!DRY) {
    const fs = require('fs');
    fs.writeFileSync('.tmp-t1.json', JSON.stringify(out, null, 1));
    console.log('已落盘 .tmp-t1.json');
  }
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
