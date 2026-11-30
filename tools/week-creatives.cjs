/* eslint-disable */
/**
 * 采集创意维度数据（素材类型分析用）
 * - 创意列表：{creativeId → 创意名}，创意名 = 上传时的素材标题
 * - 创意报表：11-24 ~ 11-29 每天每户（11-23 已超平台 7 天窗口）
 * 输出：.runtime/tmp/week/creatives.json
 */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', '.runtime', 'tmp', 'week');
const ACCOUNTS = ['130483618', '130483619', '130483620', '130483621', '130483622', '130483623'];
const DATES = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];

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
  const labels = {};
  const rows = [];
  for (const adv of ACCOUNTS) {
    try {
      const list = await api('/api/manage/structure', { advertiserId: adv, level: 'creative' });
      const arr = Array.isArray(list) ? list : list.rows || [];
      for (const c of arr) labels[`${adv}|${c.id}`] = c.name || '';
      console.log(`${adv} 创意 ${arr.length}`);
    } catch (e) {
      console.log(`${adv} 创意列表失败 ${e.message}`);
    }
  }
  for (const date of DATES) {
    let n = 0;
    for (const adv of ACCOUNTS) {
      try {
        const r = await api('/api/report/level/creative', {
          advertiserId: adv, startDate: date, endDate: date, page: 1, pageSize: 500,
        });
        for (const x of r.rows || []) {
          rows.push({
            date, adv, campaignId: String(x.campaignId), unitId: String(x.unitId), creativeId: String(x.creativeId),
            charge: Number(x.charge || 0), aclick: Number(x.aclick || 0), bclick: Number(x.bclick || 0),
            act: Number(x.activation || 0),
          });
          n += 1;
        }
      } catch (e) {
        console.log(`  ${date} ${adv} ${e.message}`);
      }
    }
    console.log(`${date}: ${n} 行`);
  }
  fs.writeFileSync(path.join(OUT, 'creatives.json'), JSON.stringify({ labels, rows }, null, 0), 'utf-8');
  console.log('完成，创意名', Object.keys(labels).length, '报表行', rows.length);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
