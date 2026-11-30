/**
 * 按「计划名日期后缀」批量开启/暂停指定账户的计划（只动当天的，历史计划不碰）。
 *
 *   node tools/switch-plans.cjs --action open  --date 1126
 *   node tools/switch-plans.cjs --action pause --date 1126
 *   node tools/switch-plans.cjs --action open  --date 1126 --accounts 130483619,130483620
 *
 * 用于「今晚 19:50 开、23:58 关」这类精确到分钟的点火/熄火：
 * 平台投放时段只能按整点（schedule_time 168 位），分钟级只能靠启停。
 * 每次动作都回读核验，输出逐户结果。
 */
const BASE = 'http://127.0.0.1:7801';

const arg = (k, def) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : def;
};
const ACTION = String(arg('--action', 'open')).toLowerCase(); // open | pause
const DATE = String(arg('--date', '')).trim(); // 1126
const ACCOUNTS = String(arg('--accounts', '130483619,130483620,130483621,130483622'))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const DRY = process.argv.includes('--dry');

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(JSON.stringify(j.message).slice(0, 300));
  return j;
}

const want = ACTION === 'open' ? 1 : 2;
const label = ACTION === 'open' ? '开启' : '暂停';

(async () => {
  const out = [];
  for (const adv of ACCOUNTS) {
    let plans = [];
    try {
      plans = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
    } catch (e) {
      out.push(`${adv}：读取计划失败 ${e.message}`);
      continue;
    }
    const list = Array.isArray(plans) ? plans : plans.rows || plans.list || [];
    // --date 1126 同时命中 -1126 与 -1126B/-1126A 这类当天变体（对照组也走同一个启停窗口）
    const suffixRe = DATE ? new RegExp(`-${DATE}[A-Z]?$`) : null;
    const targets = list.filter((p) => {
      const n = String(p.campaignName || p.name || '');
      return n.startsWith('PZ') && (!DATE || suffixRe.test(n));
    });
    if (!targets.length) {
      out.push(`${adv}：没有匹配 ${DATE || '全部 PZ'} 的计划`);
      continue;
    }
    const ids = targets.map((p) => String(p.campaignId || p.id));
    if (DRY) {
      out.push(`${adv}：待${label} ${ids.length} 个 [DRY] ${targets.map((p) => p.campaignName || p.name).join('、')}`);
      continue;
    }
    let msg;
    try {
      const r = await api('POST', '/api/manage/status', { advertiserId: adv, level: 'campaign', ids, action: ACTION === 'open' ? 'RUN' : 'PAUSE' });
      const okN = Array.isArray(r.succeeded) ? r.succeeded.length : ids.length;
      msg = `${label} ${okN}/${ids.length}`;
      if (Array.isArray(r.errors) && r.errors.length) {
        msg += `；失败 ${r.errors.length}：` + r.errors.slice(0, 2).map((e) => String(e.message || e.msg || '').slice(0, 40)).join(' / ');
      }
    } catch (e) {
      msg = `${label}异常：${e.message}`;
    }
    await new Promise((r) => setTimeout(r, 4000));
    try {
      const after = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
      const list2 = Array.isArray(after) ? after : after.rows || after.list || [];
      const bad = list2.filter((p) => ids.includes(String(p.campaignId || p.id)) && Number(p.putStatus) !== want);
      msg += bad.length ? `；回读 ${bad.length} 个未生效` : '；回读已生效 ✓';
    } catch (e) {
      msg += `；回读失败 ${e.message}`;
    }
    out.push(`${adv}：${msg}`);
  }
  console.log(`=== ${label}（${DATE || '全部'}）${DRY ? ' [DRY]' : ''} ===`);
  for (const s of out) console.log('  ' + s);
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
