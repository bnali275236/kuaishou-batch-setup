/**
 * 1130M 镜像计划（方案A 定向对照实验）
 *
 * 背景：1130 四户全部挂人群包 177032899，18:00-21:18 合计仅 82 次展示，
 *   622 付费出价从 220 提到 300 展示数毫无变化 → 瓶颈判定为定向而非出价。
 *   用户决定：不在原计划上改，**新建镜像计划**，出价保持当前值，只改定向。
 *
 * 镜像规则（与原 1130 计划唯一差异 = 定向）：
 *   原 1130：population=[177032899]，无年龄
 *   镜像   ：无 population，ages_range_v2=[18,24,31,36,41,46]（18-49，覆盖 ≤50）
 *   出价、预算、素材、版位、时段、创意/文案全部与原计划一致。
 *
 *   619 信息流·激活  出价 15 元  版位 [6]
 *   620 信息流·付费  出价 300 元 版位 [6]
 *
 * 命名：PZ<户号>-活动-出价-常规-<激活|付费>-1130M
 *   尾缀 M 用于区分镜像；push-hourly 的计划名正则已兼容 A-Z 尾缀，可正常识别。
 *
 * 用法：node tools/build-1130-mirror.cjs [--dry] [--accounts=130483619]
 */
const fs = require('fs');
const path = require('path');
const XLSX = require(path.join(__dirname, '..', 'node_modules/xlsx'));
const { planName, unitNameWithMeta, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1130M';
const PLAN_BUDGET = 500;
const ACCT_BUDGET = 1000;

/** 镜像定向：去掉人群包，回到宽年龄（18-49，即 ≤50） */
const AGES = ['18', '24', '31', '36', '41', '46'];
const TARGETING = { ages_range_v2: AGES };

const SCHEDULE = (() => {
  const bits = new Array(168).fill('0');
  for (let d = 0; d < 7; d++) {
    for (const h of [18, 19, 20, 21, 22, 23, 0]) bits[d * 24 + h] = '1';
  }
  return bits.join('');
})();

const STORES = ['huawei', 'oppo', 'vivo', 'meizu', 'smartisan', 'honor'];

const WORDINGS = [
  { id: 'C1', text: '盼之电竞开业送福利，送新人限时体验单', from: '历史' },
  { id: 'C2', text: '找陪玩护航就来盼之电竞', from: '历史' },
  { id: 'C3', text: '限时88保1000，手慢无', from: '新增' },
  { id: 'C4', text: '立抢盼之电竞开业限时体验单', from: '新增' },
  { id: 'C5', text: '大平台保障，售后无忧', from: '新增' },
  { id: 'C6', text: '88保1000活动火热进行中', from: '新增' },
  { id: 'C7', text: '护航猛攻，甜御陪玩，你想要的盼之电竞都有', from: '新增' },
  { id: 'C8', text: '陪玩护航上盼之电竞', from: '新增' },
  { id: 'C9', text: '三角洲88保1000，体验单开抢了', from: '新增' },
];

const TAGS = ['盼之电竞', '东东电竞', '陪玩', '护航', '三角洲陪玩', '三角洲护航', '体验单', '螃蟹电竞', 'PERO电竞', 'KOOK'];
const CATEGORY = 80302;
const ACTION_BAR = '立即下载';
const REC = '找陪玩护航就来盼之电竞';
const KOL = { kolUserType: 1, kolUserId: '5502712421' };
/**
 * ⚠️ 包版本铁律（2026-11-30 21:25 实测）：
 *   packageId 1099687999125 = v1.0.4 已过期，建组报 401000「当前应用包非最新版本【1.0.4】，
 *   请使用最新版本投放【1.0.5】」。最新包 = **1099688307761（v1.0.5）**。
 *   1130 原计划的组实际落在 1099688307761 上，所以它没这个问题；本次镜像必须用新包。
 */
const APP = { appId: '2199199404082', packageId: '1099688307761' };
const APK_URL =
  'https://p1-ad.adukwai.com/bs2/ad-app/YWQtYXBwOmFkX2RzcF9hcHA6NTUwMjcxMjQyMTpNRVJDSEFOVDpbQkA2YWZhMzQyMToyNTIyMzY0NjY0MTQyMQ%3D%3D.apk';
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

/** 出价 = 当前实际出价（20:48 调整后），镜像不再改动出价 */
const JOBS = [
  { adv: '130483619', tag: '619', action: 180, bid: 15, delivery: 'NORMAL', scene: [6] },
  { adv: '130483620', tag: '620', action: 190, bid: 300, delivery: 'NORMAL', scene: [6] },
];

const ONLY = (process.argv.find((a) => a.startsWith('--accounts=')) || '').split('=')[1];
const ACCOUNT_FILTER = ONLY ? new Set(ONLY.split(',').map((s) => s.trim())) : null;

function shuffle(arr, seedStr) {
  let seed = 0;
  for (const c of seedStr) seed = (seed * 31 + c.charCodeAt(0)) % 2147483647;
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  if (j.statusCode && j.statusCode >= 400) {
    throw new Error(
      `API ${j.statusCode}: ${typeof j.message === 'string' ? j.message : JSON.stringify(j.message).slice(0, 400)}`,
    );
  }
  return j;
}

async function watchTask(id) {
  for (let i = 0; i < 480; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const t = await api('GET', `/api/plan/tasks/${id}`);
    if (['DONE', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(t.status)) {
      console.log(`  任务结束：${t.status} 成功 ${t.succeeded}/${t.totalItems} 失败 ${t.failed}`);
      for (const it of t.items || []) {
        if (it.status !== 'SUCCEEDED')
          console.log(`    [${it.status}] ${it.level} ${it.displayName} :: ${String(it.errorMessage || '').slice(0, 240)}`);
      }
      return t;
    }
    if (i % 12 === 0) {
      const c = {};
      for (const it of t.items || []) c[it.status] = (c[it.status] || 0) + 1;
      console.log(`  ... ${JSON.stringify(c)}`);
    }
  }
  console.log('  超时未结束，稍后复查');
  return null;
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);

  // 共享素材库：与原 1130 完全同一批（活动 / 美女陪玩），保证「素材」不是变量
  const raw = await api('GET', '/api/plan/assets/videos?advertiserId=130483618&force=1');
  const lib = (Array.isArray(raw) ? raw : [])
    .map((v) => ({
      photoId: String(v.id),
      name: String(v.name || '').replace(/\.mp4$/i, '').trim(),
      status: Number(v.status || 0),
    }))
    .filter((m) => (m.status === 1 || m.status === 4) && /活动|美女陪玩/.test(m.name));

  console.log(`可用素材 ${lib.length} 条（活动 / 美女陪玩）— 与原 1130 同批`);
  lib.forEach((m) => console.log(`  · ${m.name}  ${m.photoId}`));

  const mapOut = { date: DATE, note: '镜像计划：去人群包 + 年龄 18-49，其余与原 1130 一致', wordings: WORDINGS, plans: {} };

  for (const job of JOBS) {
    if (ACCOUNT_FILTER && !ACCOUNT_FILTER.has(job.adv)) continue;

    const name = planName({ tag: job.tag, batch: '活动', bidMode: 'OCPX', delivery: job.delivery, action: job.action, date: DATE });
    const order = shuffle(WORDINGS, `w1130-${job.tag}`); // 与原计划同一洗牌种子 → 同素材同文案

    const mapping = lib.map((m, i) => ({ m, w: order[i % order.length], idx: i }));
    const units = mapping.map(({ m, w, idx }) => ({
      unitName: unitNameWithMeta(name, idx, w.id),
      videos: [{ photoId: m.photoId, name: m.name, description: w.text }],
    }));

    const row = {
      rowNo: 1,
      advertiserId: job.adv,
      campaignName: name,
      campaignType: 2,
      adType: 0,
      campaignDayBudgetYuan: PLAN_BUDGET,
      searchQuick: 1,
      searchExtend: null,
      campaignBidType: 0,
      unitName: name,
      bidType: 10,
      cpaBidYuan: job.bid,
      ocpxActionType: job.action,
      appId: APP.appId,
      packageId: APP.packageId,
      url: APK_URL,
      photoId: lib[0].photoId,
      sceneIds: job.scene,
      unitType: 4,
      beginTime: today,
      platformOs: 1,
      showMode: 2,
      materialType: 1,
      creativeName: creativeName(lib[0].name),
      creativeNameSameAsMaterial: true,
      actionBarText: ACTION_BAR,
      creativeCategory: CATEGORY,
      creativeTags: TAGS,
      recommendation: REC,
      clickMonitorUrl: clickUrl(`kspzdj${job.tag}`),
      targeting: TARGETING,
      scheduleTime: SCHEDULE,
      useAppMarket: 1,
      appStores: STORES,
      outerLoopNative: 1,
      ...KOL,
      units,
    };

    console.log(`\n--- ${name}`);
    console.log(
      `    ${job.tag} 出价 ${job.bid} 元｜信息流[6]｜**无人群包 + 年龄 18-49**｜计划预算 ${PLAN_BUDGET}｜${units.length} 组 × 1 素材｜时段 18:00-01:00`,
    );

    mapOut.plans[job.tag] = {
      plan: name,
      adv: job.adv,
      bid: job.bid,
      targeting: TARGETING,
      units: mapping.map((x) => ({ unit: unitNameWithMeta(name, x.idx, x.w.id), material: x.m.name, photoId: x.m.photoId, wordingId: x.w.id })),
    };

    const t = await api('POST', '/api/plan/tasks', {
      name: `1130M·${job.tag}-镜像(去人群包)`,
      rows: [row],
      initialStatus: 'RUNNING',
      dryRun: DRY,
    });
    if (DRY) {
      console.log(`  [DRY] 校验通过：${JSON.stringify(t).slice(0, 200)}`);
      continue;
    }
    console.log(`  任务 #${t.id} 已创建：${t.totalItems} 条目`);
    const done = await watchTask(t.id);
    if (!done || done.succeeded === 0) continue;

    // 回读核验：出价 + 定向是否真的没带人群包
    await new Promise((r) => setTimeout(r, 6000));
    const ps = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'campaign' });
    const camp = (Array.isArray(ps) ? ps : ps.rows || []).find((p) => String(p.name || '') === name);
    if (!camp) {
      console.log('  ⚠️ 回读不到镜像计划');
      continue;
    }
    const cid = String(camp.campaignId || camp.id);
    const us = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'unit', campaignId: cid });
    const ul = Array.isArray(us) ? us : us.rows || [];
    const pops = new Set();
    const ages = new Set();
    ul.forEach((u) => {
      (u.raw?.target?.population || []).forEach((p) => pops.add(p));
      const a = u.raw?.target?.ages_range_v2;
      ages.add(a ? JSON.stringify(a) : 'null');
    });
    console.log(
      `  回读：${camp.putStatusText || camp.putStatus}｜预算 ${camp.dayBudgetYuan}｜组 ${ul.length}｜出价 ${[...new Set(ul.map((u) => u.bidYuan))].join('/')}｜人群包 ${[...pops].length ? [...pops].join(',') : '无 ✅'}｜年龄 ${[...ages].join(',')}`,
    );
  }

  if (!DRY) {
    const mapPath = path.join(__dirname, '..', '.runtime', 'wording-1130M.json');
    fs.writeFileSync(mapPath, JSON.stringify(mapOut, null, 2), 'utf-8');
    console.log(`\n埋点表已保存：${mapPath}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
