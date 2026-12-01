#!/usr/bin/env node
/**
 * 广告语埋点回填：把「任务引擎历史创建的创意」补写进 CreativeAttribute。
 *
 * 背景：平台 creative/list 与 creative/detail 都**不回传广告语**（description），
 * 创意建完之后平台侧就读不回来了。唯一可靠的来源是建任务时冻结在
 * BatchTaskItem.payloadJson 里的原始请求体 —— 本脚本把它回填进库。
 *
 * 用法：
 *   node tools/backfill-wording.cjs               # 全量回填（幂等，可重复跑）
 *   node tools/backfill-wording.cjs --dry         # 只看会写多少条
 *   node tools/backfill-wording.cjs --since=113   # 只处理 taskId >= 113 的任务
 *   node tools/backfill-wording.cjs --show        # 回填后打印文案分布
 */
const path = require('path');
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');

const ARGS = process.argv.slice(2);
const has = (k) => ARGS.some((a) => a === `--${k}` || a.startsWith(`--${k}=`));
const val = (k, d = null) => {
  const hit = ARGS.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};

const DRY = has('dry');
const SHOW = has('show');
const SINCE = Number(val('since', 0)) || 0;

function dataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  // 与 Electron / 网页版一致：Windows 落在 %APPDATA%\快手投放工作台
  const base = process.env.APPDATA || path.join(process.env.HOME || process.cwd(), '.config');
  return path.join(base, '快手投放工作台');
}

const dbFile = path.join(dataDir(), 'app.db');
if (!fs.existsSync(dbFile)) {
  console.error(`找不到数据库：${dbFile}`);
  process.exit(1);
}
const prisma = new PrismaClient({ datasources: { db: { url: `file:${dbFile.replace(/\\/g, '/')}` } } });

function pickFields(item, payload) {
  const tags = Array.isArray(payload.creative_tag) ? payload.creative_tag.map(String) : null;
  return {
    advertiserId: item.advertiserId,
    creativeId: String(item.platformId),
    creativeName: payload.creative_name ? String(payload.creative_name) : item.displayName || null,
    description: payload.description != null ? String(payload.description) : null,
    plcDescription: payload.native_plc_description != null ? String(payload.native_plc_description) : null,
    categoryName: payload.creative_category != null ? String(payload.creative_category) : null,
    tagsJson: tags && tags.length ? JSON.stringify(tags) : null,
    actionBarText: payload.action_bar_text != null ? String(payload.action_bar_text) : null,
    unitId: payload.unit_id != null ? String(payload.unit_id) : null,
    campaignId: payload.campaign_id != null ? String(payload.campaign_id) : null,
  };
}

(async () => {
  console.log(`数据库：${dbFile}`);
  const items = await prisma.batchTaskItem.findMany({
    where: {
      level: 'CREATIVE',
      status: 'SUCCEEDED',
      platformId: { not: null },
      ...(SINCE ? { taskId: { gte: SINCE } } : {}),
    },
    orderBy: { id: 'asc' },
  });
  console.log(`待处理创意条目：${items.length} 条${SINCE ? `（taskId >= ${SINCE}）` : ''}`);

  const existing = new Map(
    (await prisma.creativeAttribute.findMany({
      where: { creativeId: { in: items.map((i) => String(i.platformId)) } },
    })).map((r) => [`${r.advertiserId}|${r.creativeId}`, r]),
  );

  let created = 0;
  let filled = 0; // 已有行但本次补上了广告语
  let kept = 0; // 已有广告语，跳过
  let empty = 0; // payload 本身没广告语
  let broken = 0;

  for (const item of items) {
    let payload;
    try {
      payload = JSON.parse(item.payloadJson);
    } catch {
      broken += 1;
      continue;
    }
    const f = pickFields(item, payload);
    if (!f.description) empty += 1;

    const prev = existing.get(`${f.advertiserId}|${f.creativeId}`);
    if (prev?.description && !f.description) {
      kept += 1;
      continue;
    }
    if (prev?.description && f.description) {
      // 已有广告语：只在内容一致时算 kept，不一致则以创建 payload 为准（它是原始入参）
      if (prev.description === f.description) {
        kept += 1;
        continue;
      }
    }

    const data = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null));
    delete data.advertiserId;
    delete data.creativeId;

    if (DRY) {
      if (prev) filled += 1;
      else created += 1;
      continue;
    }

    await prisma.creativeAttribute.upsert({
      where: { advertiserId_creativeId: { advertiserId: f.advertiserId, creativeId: f.creativeId } },
      create: {
        advertiserId: f.advertiserId,
        creativeId: f.creativeId,
        creativeName: f.creativeName,
        campaignId: f.campaignId,
        unitId: f.unitId,
        description: f.description,
        plcDescription: f.plcDescription,
        categoryName: f.categoryName,
        tagsJson: f.tagsJson,
        actionBarText: f.actionBarText,
      },
      // 非空字段才覆盖：payload 缺某字段时不要抹掉库里已有的值
      update: data,
    });
    if (prev) filled += 1;
    else created += 1;
  }

  console.log(
    `${DRY ? '[干跑] ' : ''}新增 ${created} · 补充广告语 ${filled} · 已存在跳过 ${kept} · payload 无广告语 ${empty} · payload 解析失败 ${broken}`,
  );

  const total = await prisma.creativeAttribute.count();
  const withDesc = await prisma.creativeAttribute.count({ where: { description: { not: null } } });
  console.log(`库内创意属性合计 ${total} 条，其中有广告语 ${withDesc} 条`);

  if (SHOW) {
    const rows = await prisma.creativeAttribute.findMany({
      where: { description: { not: null } },
      select: { advertiserId: true, description: true, creativeName: true },
    });
    const byDesc = new Map();
    for (const r of rows) {
      const k = r.description;
      const o = byDesc.get(k) || { n: 0, accounts: new Set(), samples: [] };
      o.n += 1;
      o.accounts.add(r.advertiserId.slice(-3));
      if (o.samples.length < 2) o.samples.push(r.creativeName || '');
      byDesc.set(k, o);
    }
    console.log('\n广告语分布（按创意数）：');
    [...byDesc.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .forEach(([d, o]) =>
        console.log(
          `  ${String(o.n).padStart(4)} 条 · ${[...o.accounts].join('/')} · ${d}  ←  ${o.samples.join(' / ')}`,
        ),
      );
  }

  await prisma.$disconnect();
})().catch(async (e) => {
  console.error('失败：', e.message);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
