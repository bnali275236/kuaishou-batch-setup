/**
 * 按百分比批量调整「在投组」出价（cpa_bid）。
 *
 *   node tools/bid-adjust.cjs --accounts=130483621,130483622 --pct=10
 *   node tools/bid-adjust.cjs --accounts=all --pct=10 --suffix=-1126 --dry
 *   node tools/bid-adjust.cjs --accounts=130483621 --to=16.5      # 直接指定目标价
 *
 * 规则：
 *   - 只动 campaignName 以 --suffix 结尾的计划（默认 -1126，不含 -1126B 对照组）
 *   - 只动 putStatus=1 的组，暂停组不碰
 *   - 改完自动回读核验，逐组打印 旧价 → 新价
 *   - 出价单位：接口收「元」，内部转厘（16.5 元 = 16500 厘）；保留 2 位小数
 */
const BASE = 'http://127.0.0.1:7801';

const arg = (k, def) => {
  const i = process.argv.indexOf(k);
  if (i >= 0) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(k + '='));
  if (eq) return eq.slice(k.length + 1);
  return def;
};
const ACCOUNTS = String(arg('--accounts', '130483621,130483622'))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const PCT = arg('--pct', null) ? Number(arg('--pct')) : null;
const TO = arg('--to', null) ? Number(arg('--to')) : null;
const SUFFIX = String(arg('--suffix', '-1126')).trim();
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

const round2 = (n) => Math.round(Number(n) * 100) / 100;

(async () => {
  if (PCT == null && TO == null) throw new Error('必须给 --pct 或 --to');
  for (const adv of ACCOUNTS) {
    const ps = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
    const camps = (Array.isArray(ps) ? ps : []).filter((p) => String(p.campaignName || p.name || '').endsWith(SUFFIX));
    if (!camps.length) {
      console.log(`${adv}：没有以 ${SUFFIX} 结尾的计划`);
      continue;
    }
    for (const p of camps) {
      const cid = String(p.campaignId || p.id);
      const name = String(p.campaignName || p.name || '');
      const us = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'unit', campaignId: cid });
      const live = (Array.isArray(us) ? us : []).filter((u) => Number(u.putStatus) === 1);
      if (!live.length) {
        console.log(`${adv} ${name}：没有在投组，跳过`);
        continue;
      }
      const olds = [...new Set(live.map((u) => Number(u.bidYuan)))];
      const targets = TO != null ? live.map(() => round2(TO)) : live.map((u) => round2(Number(u.bidYuan) * (1 + PCT / 100)));
      const newBid = [...new Set(targets)];
      console.log(`\n${adv} ${name}｜在投组 ${live.length}｜当前出价 ${olds.join('/')} → 目标 ${newBid.join('/')}`);
      if (newBid.length > 1) console.log('  ⚠️ 组出价不一致，将按各自当前价分别计算');
      if (DRY) {
        live.forEach((u, i) => console.log(`  [DRY] ${u.unitId || u.id} ${u.bidYuan} → ${targets[i]}`));
        continue;
      }
      // ⚠️ 批量传多个 unit_ids 会报 500000「系统错误」，只能逐组串行改（2026-11-26 实测）
      let okCount = 0;
      for (let i = 0; i < live.length; i++) {
        const u = live[i];
        const uid = String(u.unitId || u.id);
        const bid = targets[i];
        if (Math.abs(Number(u.bidYuan) - bid) < 0.005) {
          okCount++;
          continue;
        }
        try {
          const r = await api('POST', '/api/manage/unit-bid', { advertiserId: adv, unitIds: [uid], bidYuan: bid });
          if (Array.isArray(r.errors) && r.errors.length) throw new Error(JSON.stringify(r.errors).slice(0, 160));
          okCount++;
          console.log(`  ${uid} ${u.bidYuan} → ${bid} ✓`);
        } catch (e) {
          console.log(`  ${uid} ${u.bidYuan} → ${bid} 失败：${e.message}`);
        }
        await new Promise((r) => setTimeout(r, 800));
      }
      console.log(`  合计 ${okCount}/${live.length} 组已改到目标价`);
      await new Promise((r) => setTimeout(r, 5000));
      const after = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'unit', campaignId: cid });
      const got = [...new Set((Array.isArray(after) ? after : []).filter((u) => Number(u.putStatus) === 1).map((u) => Number(u.bidYuan)))];
      const ok = got.length === 1 && Math.abs(got[0] - newBid[0]) < 0.005;
      console.log(`  回读：在投组出价 ${got.join('/')} ${ok ? '✓ 已生效' : '⚠️ 与目标不一致，稍后复查'}`);
    }
  }
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
