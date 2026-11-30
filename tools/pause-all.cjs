/**
 * 全量暂停：把指定账户下「所有计划」压暂停（含历史计划与投放中计划）
 * 用法：node tools/pause-all.cjs [--accounts 130483618,...] [--dry]
 * 说明：平台对周期稳投计划禁止启停（401000），此类会如实报失败，不算异常。
 */
const BASE = 'http://127.0.0.1:7801';

const arg = (k, def) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : def;
};
const ACCOUNTS = String(
  arg('--accounts', '130483618,130483619,130483620,130483621,130483622,130483623'),
).split(',').map((s) => s.trim()).filter(Boolean);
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

(async () => {
  const summary = [];
  for (const adv of ACCOUNTS) {
    let plans = [];
    try {
      plans = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
    } catch (e) {
      summary.push(`${adv} 读取计划失败：${e.message}`);
      continue;
    }
    const running = plans.filter((p) => Number(p.putStatus) === 1);
    if (!running.length) {
      summary.push(`${adv}：${plans.length} 个计划全部已是暂停态`);
      continue;
    }
    if (DRY) {
      summary.push(`${adv}：待暂停 ${running.length}/${plans.length} 个 [DRY]`);
      continue;
    }
    const ids = running.map((p) => String(p.id));
    let msg = '';
    try {
      const r = await api('POST', '/api/manage/status', {
        advertiserId: adv, level: 'campaign', ids, action: 'PAUSE',
      });
      const okN = Array.isArray(r.succeeded) ? r.succeeded.length : ids.length;
      msg = `暂停 ${okN}/${ids.length} 成功`;
      if (Array.isArray(r.errors) && r.errors.length) {
        msg += `；失败 ${r.errors.length}：` + r.errors.slice(0, 3)
          .map((e) => `${e.id || e.campaign_id || ''} ${String(e.message || e.msg || '').slice(0, 40)}`).join(' / ');
      }
    } catch (e) {
      msg = `批量暂停异常：${e.message}`;
    }
    // 回读核验
    await new Promise((r) => setTimeout(r, 5000));
    try {
      const after = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
      const stillRunning = after.filter((p) => Number(p.putStatus) === 1);
      msg += stillRunning.length
        ? `；回读仍有 ${stillRunning.length} 个在投：` + stillRunning.slice(0, 4).map((p) => `${p.name}(${p.id})`).join('、')
        : '；回读全部暂停 ✓';
    } catch (e) {
      msg += `；回读失败 ${e.message}`;
    }
    summary.push(`${adv}（共 ${plans.length} 计划）：${msg}`);
  }
  console.log('=== 全量暂停结果' + (DRY ? ' [DRY]' : '') + ' ===');
  for (const s of summary) console.log('  ' + s);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
