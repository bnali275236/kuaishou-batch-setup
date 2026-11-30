/* eslint-disable */
/** 给上周计划报表补计划名：按户批量调 /api/manage/structure/by-ids，输出 week/labels.json */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', '.runtime', 'tmp', 'week');

async function api(url, body) {
  const res = await fetch('http://127.0.0.1:7801' + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(180000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(String(j.message).slice(0, 200));
  return j;
}

(async () => {
  const files = fs.readdirSync(OUT).filter((f) => f.startsWith('plan-'));
  const byAcc = new Map();
  for (const f of files) {
    for (const r of JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf-8'))) {
      if (!r.campaignId) continue;
      const s = byAcc.get(r.advertiserId) || new Set();
      s.add(String(r.campaignId));
      byAcc.set(r.advertiserId, s);
    }
  }
  const labels = {};
  for (const [adv, ids] of byAcc) {
    try {
      const rows = await api('/api/manage/structure/by-ids', { advertiserId: adv, level: 'campaign', ids: [...ids] });
      for (const r of rows) labels[`${adv}|${r.id}`] = { name: r.name, putStatus: r.putStatus };
    } catch (e) {
      console.log(`${adv} 取名称失败：${e.message}`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'labels.json'), JSON.stringify(labels, null, 1), 'utf-8');
  console.log('标签数', Object.keys(labels).length);
  for (const [k, v] of Object.entries(labels)) console.log(k.slice(-3) + ' ' + k.split('|')[1] + ' ' + (v.name || '(无名)'));
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
