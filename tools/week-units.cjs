/* eslint-disable */
/** 采集六户全部组结构，按计划聚合出价/年龄/人群包/版位，输出 week/units.json */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', '.runtime', 'tmp', 'week');
const ACCOUNTS = ['130483618', '130483619', '130483620', '130483621', '130483622', '130483623'];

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
  const byCampaign = {};
  for (const adv of ACCOUNTS) {
    let units = [];
    try {
      units = await api('/api/manage/structure', { advertiserId: adv, level: 'unit' });
      if (!Array.isArray(units)) units = units.rows || [];
    } catch (e) {
      console.log(`${adv} 组结构失败：${e.message}`);
      continue;
    }
    for (const u of units) {
      const key = `${adv}|${u.campaignId}`;
      const o = byCampaign[key] || { bids: [], bidTypes: [], ages: [], population: [], scenes: [], actions: [], unitCount: 0 };
      o.unitCount += 1;
      if (Number(u.bidYuan) > 0) o.bids.push(Number(u.bidYuan));
      if (u.bidType != null) o.bidTypes.push(Number(u.bidType));
      const t = (u.raw && u.raw.target) || {};
      if (Array.isArray(t.ages_range_v2)) o.ages.push(t.ages_range_v2.join('-'));
      if (Array.isArray(t.population) && t.population.length) o.population.push(t.population.join('+'));
      if (Array.isArray(u.sceneIds)) o.scenes.push(u.sceneIds.join('+'));
      if (u.raw && u.raw.ocpx_action_type != null) o.actions.push(Number(u.raw.ocpx_action_type));
      byCampaign[key] = o;
    }
    console.log(`${adv}: ${units.length} 组`);
  }
  const uniq = (a) => [...new Set(a)];
  const out = {};
  for (const [k, v] of Object.entries(byCampaign)) {
    out[k] = {
      unitCount: v.unitCount,
      bids: [...new Set(v.bids)].sort((a, b) => a - b),
      bidTypes: uniq(v.bidTypes),
      ages: uniq(v.ages),
      population: uniq(v.population),
      scenes: uniq(v.scenes),
      ocpxAction: uniq(v.actions),
    };
  }
  fs.writeFileSync(path.join(OUT, 'units.json'), JSON.stringify(out, null, 1), 'utf-8');
  console.log('计划数', Object.keys(out).length);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
