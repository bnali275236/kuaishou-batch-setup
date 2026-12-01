#!/usr/bin/env node
/**
 * 重建「组 → 广告语」映射表（按日期后缀）。
 *
 * 为什么需要：搭建脚本是逐户跑的，每户跑完都会各自写一份映射，
 * 后跑的会覆盖前面的。本工具从平台回读组名（尾部带 -C编号）+
 * 本地 CreativeAttribute.description，重建完整映射并落文件。
 *
 * 用法：
 *   node tools/wording-map.cjs --date=1201
 *   node tools/wording-map.cjs --date=1201 --accounts=619,620
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const ARGS = process.argv.slice(2);
const val = (k, d = null) => {
  const hit = ARGS.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};

const BASE = process.env.WKBD_BASE || 'http://127.0.0.1:7801';
const DATE = val('date') || new Date().toISOString().slice(5, 10).replace('-', '');
const ACC = {
  '618': '130483618', '619': '130483619', '620': '130483620',
  '621': '130483621', '622': '130483622', '623': '130483623',
};
const picks = (val('accounts') || '619,620,621,622').split(',').map((s) => s.trim()).filter(Boolean);
const JOBS = picks.map((k) => ({ tag: k, adv: ACC[k] || k }));

function dataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  const base = process.env.APPDATA || path.join(process.env.HOME || process.cwd(), '.config');
  return path.join(base, '快手投放工作台');
}
const prisma = new PrismaClient({
  datasources: { db: { url: `file:${path.join(dataDir(), 'app.db').replace(/\\/g, '/')}` } },
});

const post = (url, body) =>
  fetch(BASE + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(150000),
  }).then((r) => r.json());

(async () => {
  const out = { date: DATE, generatedAt: new Date().toISOString(), plans: {} };

  for (const job of JOBS) {
    const ps = await post('/api/manage/structure', { advertiserId: job.adv, level: 'campaign' });
    const pl = Array.isArray(ps) ? ps : ps.rows || [];
    const camp = pl
      .filter((p) => String(p.name || '').includes(`-${DATE}`))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))[0];
    if (!camp) {
      console.log(`${job.tag}：无 -${DATE} 计划，跳过`);
      continue;
    }
    const cid = String(camp.id || camp.campaignId);
    const us = await post('/api/manage/structure', { advertiserId: job.adv, level: 'unit', campaignId: cid });
    const ul = Array.isArray(us) ? us : us.rows || [];
    const cs = await post('/api/manage/structure', { advertiserId: job.adv, level: 'creative', campaignId: cid });
    const cl = Array.isArray(cs) ? cs : cs.rows || [];

    // 创意 → 广告语（本地表；平台不回传，这份是唯一来源）
    const ids = cl.map((c) => String(c.id || c.creativeId)).filter(Boolean);
    const attrs = ids.length
      ? await prisma.creativeAttribute.findMany({
          where: { advertiserId: job.adv, creativeId: { in: ids } },
        })
      : [];
    const descByCreative = new Map(attrs.map((a) => [a.creativeId, a.description]));

    const units = ul
      .map((u) => {
        const uid = String(u.id || u.unitId);
        const name = String(u.name || '');
        const m = /-(C\d+)$/.exec(name);
        const c = cl.find((x) => String((x.raw || {}).unit_id) === uid) || cl.find((x) => String(x.name) === name);
        return {
          unitId: uid,
          unit: name,
          wordingId: m ? m[1] : null,
          wording: c ? descByCreative.get(String(c.id || c.creativeId)) || null : null,
          material: c ? String(c.name || '') : null,
          bidYuan: u.bidYuan ?? null,
          status: u.putStatusText || u.putStatus || null,
        };
      })
      .sort((a, b) => a.unit.localeCompare(b.unit));

    out.plans[job.tag] = { plan: camp.name, campaignId: cid, adv: job.adv, units };
    const miss = units.filter((x) => !x.wording).length;
    console.log(`\n== ${job.tag}  ${camp.name}  组 ${units.length}｜缺文案 ${miss}`);
    units.forEach((u) => console.log(`   ${u.unit.slice(-14).padEnd(15)} ${String(u.wording || '（缺）').slice(0, 30)}  ← ${u.material || ''}`));
  }

  const file = path.join(__dirname, '..', '.runtime', `wording-${DATE}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2), 'utf-8');
  console.log(`\n映射表已写入：${file}`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error('失败：', e.message);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
