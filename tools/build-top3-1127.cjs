/**
 * 619 信息流·激活 —— 爆款 Top3 单档测试（用户 2026-11-27 20:46 指令）
 *
 *   1 个计划 · 出价 5 元 · 无定向（不挂人群包、不限年龄）
 *   · 3 个组 · 每组 1 条创意
 *   · 素材 = 历史转化数（激活）Top3
 *   · 计划预算 500 元/天 · 长期投放（不传 end_time / schedule_time）
 *
 * 素材排名口径：MaterialDailyStat 2026-09-23 ~ 11-27 按 photoId 汇总 activation
 *   1 5198561562074839652  品牌背书-01        45
 *   2 5255982455203158163  1119 AI真人口播(2)  30
 *   3 5248382631974892836  1123 AIGC           25
 *
 * 用法：node tools/build-top3-1127.cjs [--dry]
 */
const { planName, unitNameWithMeta, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1127';
const ADV = '130483619';
const TAG = '619';
const BID = 5;
const PLAN_BUDGET = 500;

/** 历史转化数 Top3（激活 45 / 30 / 25） */
const TOP3 = [
  { photoId: '5198561562074839652', name: '自产-混剪-20261119-林婕-盼之电竞-品牌背书-01', hit: 45 },
  { photoId: '5255982455203158163', name: '1119-盼之电竞-AI真人口播（2）', hit: 30 },
  { photoId: '5248382631974892836', name: '1123-盼之电竞-AIGC', hit: 25 },
];

const TAGS = ['盼之电竞', '东东电竞', '陪玩', '护航', '三角洲陪玩', '三角洲护航', '体验单', '螃蟹电竞', 'PERO电竞', 'KOOK'];
const CATEGORY = 80302;
const ACTION_BAR = '立即下载';
const REC = '找陪玩护航就来盼之电竞';
const KOL = { kolUserType: 1, kolUserId: '5502712421' };
const APP = { appId: '2199199404082', packageId: '1099687999125' };
const APK_URL =
  'https://p1-ad.adukwai.com/bs2/ad-app/YWQtYXBwOmFkX2RzcF9hcHA6NTUwMjcxMjQyMTpNRVJDSEFOVDpbQkA2YWZhMzQyMToyNTIyMzY0NjY0MTQyMQ%3D%3D.apk';
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

/** 广告语：3 组各走一个角度，避免同句堆叠（沿用 A / 新角度 / 新角度） */
const DESCS = [
  '盼之电竞开业送福利，送新人限时体验单',
  '三角洲陪玩护航，认证大神一口价',
  '缺队友？护航陪玩随叫随到',
];

function shortTag(name) {
  return String(name || '')
    .replace(/\.(mp4|mov)$/i, '')
    .replace(/^\d{4}-盼之电竞-/, '')
    .replace(/^自产-混剪-\d+-\S+?-盼之电竞-/, '')
    .replace(/[（）()]/g, '')
    .trim();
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
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const t = await api('GET', `/api/plan/tasks/${id}`);
    if (['DONE', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(t.status)) {
      console.log(`  任务结束：${t.status} 成功 ${t.succeeded}/${t.totalItems} 失败 ${t.failed}`);
      for (const it of (t.items || [])) {
        if (it.status !== 'SUCCEEDED')
          console.log(`    [${it.status}] ${it.level} ${it.displayName} :: ${String(it.errorMessage || '').slice(0, 220)}`);
      }
      return t;
    }
    if (i % 12 === 0) {
      const c = {};
      for (const it of t.items || []) c[it.status] = (c[it.status] || 0) + 1;
      console.log(`  ... ${JSON.stringify(c)}`);
    }
  }
  console.log('  超时未结束，稍后用任务接口复查');
  return null;
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);

  // 素材可用性先校验（不在可用库直接不出任务）
  const raw = await api('GET', `/api/plan/assets/videos?advertiserId=${ADV}&force=1`);
  const lib = (Array.isArray(raw) ? raw : []).map((v) => ({
    photoId: String(v.id),
    name: String(v.name || '').replace(/\.mp4$/i, '').trim(),
    status: Number(v.status || 0),
  }));
  const byId = new Map(lib.map((m) => [m.photoId, m]));
  const picks = [];
  for (const t of TOP3) {
    const m = byId.get(t.photoId);
    if (!m) {
      console.log(`⚠️ Top${t.hit} 素材 ${t.photoId} 不在素材库，跳过`);
      continue;
    }
    if (!(m.status === 1 || m.status === 4)) {
      console.log(`⚠️ ${m.name} 状态 ${m.status}（未通过审核/转码），跳过`);
      continue;
    }
    picks.push({ ...m, hit: t.hit });
  }
  if (!picks.length) throw new Error('没有可用素材，终止');
  console.log(`素材校验通过 ${picks.length}/3：${picks.map((p) => `${p.name}(${p.hit})`).join(' / ')}`);

  const name = planName({ tag: TAG, batch: '爆款Top3', bidMode: 'OCPX', delivery: 'NORMAL', action: 180, date: DATE });

  const units = picks.map((m, i) => ({
    unitName: unitNameWithMeta(name, i, shortTag(m.name)),
    videos: [{ photoId: m.photoId, name: m.name, description: DESCS[i % DESCS.length] }],
  }));

  const row = {
    rowNo: 1,
    advertiserId: ADV,
    campaignName: name,
    campaignType: 2,
    adType: 0,
    campaignDayBudgetYuan: PLAN_BUDGET,
    searchQuick: 1,
    campaignBidType: 0,
    unitName: name,
    bidType: 10,
    cpaBidYuan: BID,
    ocpxActionType: 180,
    appId: APP.appId,
    packageId: APP.packageId,
    url: APK_URL,
    photoId: picks[0].photoId,
    sceneIds: [6],
    unitType: 4,
    beginTime: today,
    platformOs: 1,
    showMode: 2,
    materialType: 1,
    creativeName: creativeName(picks[0].name),
    creativeNameSameAsMaterial: true,
    actionBarText: ACTION_BAR,
    creativeCategory: CATEGORY,
    creativeTags: TAGS,
    recommendation: REC,
    clickMonitorUrl: clickUrl(`kspzdj${TAG}`),
    // 无定向：不传 population / ages_range_v2，只保留安卓端与「不限」行为
    targeting: {},
    outerLoopNative: 1,
    ...KOL,
    units,
  };

  console.log(
    `\n--- ${name}\n    1 计划 · ${units.length} 组 × 1 创意｜出价 ${BID} 元｜计划预算 ${PLAN_BUDGET}｜信息流[6]｜无人群包 / 不限年龄\n` +
      units.map((u) => `    · ${u.unitName} → ${u.videos[0].name}｜广告语「${u.videos[0].description}」`).join('\n'),
  );

  const t = await api('POST', '/api/plan/tasks', { name: `Top3-${DATE}·619`, rows: [row], initialStatus: 'RUNNING', dryRun: DRY });
  if (DRY) {
    console.log(`[DRY] 校验通过：${JSON.stringify(t).slice(0, 300)}`);
    return;
  }
  console.log(`任务 #${t.id} 已创建：${t.totalItems} 条目`);
  const done = await watchTask(t.id);
  if (!done || done.succeeded === 0) return;

  // 回读核验
  await new Promise((r) => setTimeout(r, 6000));
  const ps = await api('POST', '/api/manage/structure', { advertiserId: ADV, level: 'campaign' });
  const camp = (Array.isArray(ps) ? ps : ps.rows || []).find((p) => String(p.campaignName || p.name || '') === name);
  if (!camp) {
    console.log('⚠️ 回读不到新计划');
    return;
  }
  const cid = String(camp.campaignId || camp.id);
  const us = await api('POST', '/api/manage/structure', { advertiserId: ADV, level: 'unit', campaignId: cid });
  const ul = Array.isArray(us) ? us : us.rows || [];
  const cs = await api('POST', '/api/manage/structure', { advertiserId: ADV, level: 'creative', campaignId: cid });
  const cl = Array.isArray(cs) ? cs : cs.rows || [];
  console.log(`\n回读：计划 ${camp.campaignName}｜状态 ${camp.putStatusText || camp.putStatus}｜预算 ${camp.dayBudgetYuan} 元｜组 ${ul.length}｜创意 ${cl.length}`);
  ul.forEach((u) => console.log(`  ${u.name}｜出价 ${u.bidYuan}｜${u.putStatusText || u.putStatus}`));
  if (ul[0]) {
    const d = await api('POST', '/api/manage/structure/by-ids', { advertiserId: ADV, level: 'unit', ids: [String(ul[0].unitId || ul[0].id)] });
    const r = (Array.isArray(d) ? d[0] : d).raw || {};
    console.log(`  首组定向 → population ${JSON.stringify(r.target && r.target.population)}｜ages_range_v2 ${JSON.stringify(r.target && r.target.ages_range_v2)}｜版位 ${JSON.stringify(r.scene_id)}｜cpa_bid ${r.cpa_bid}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
