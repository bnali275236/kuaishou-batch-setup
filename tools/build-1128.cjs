/**
 * 1128 双计划：全素材满载（用户 2026-11-28 20:26 指令）
 *
 *   619 信息流·激活：出价 5 元，年龄 ≤50 岁（ages_range_v2 18/24/31/36/41/46 = 18-49），计划预算 500
 *   620 信息流·付费：出价 200 元，人群包「三角洲网红」177009825，计划预算 500
 *
 *   两个计划素材用法完全相同：共享库**全部可用素材**上齐，每组 5 条创意（末组不足 5 条按实际填）
 *   1 计划 · N 组 · 每组 ≤5 条创意
 *
 * 用法：node tools/build-1128.cjs [--dry] [--accounts=130483619]
 */
const { planName, unitNameWithMeta, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1128';
const PLAN_BUDGET = 500;
const PER_UNIT = 5; // 每组素材条数（细则 1124：每组固定 5 条）

/** 50 岁以内 = 18-49：18/24/31/36/41/46 六档（46 档就是 46-49，不含 50 档） */
const AGE_UNDER_50 = ['18', '24', '31', '36', '41', '46'];
/** 最新的三角洲人群包 */
const POP_DELTA = ['177009825'];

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

/** 广告语：整段轮转，偶数位沿用历史 A/B，奇数位走新角度，避免同句堆叠 */
const DESC_OLD = ['盼之电竞开业送福利，送新人限时体验单', '找陪玩护航就来盼之电竞'];
const DESC_NEW = [
  '三角洲陪玩护航，认证大神一口价',
  '缺队友？护航陪玩随叫随到',
  '上千场大神带队，陪你上分',
  '账号交易走担保流程，放心下单',
  '新人首单立减，先试一单',
  '深夜也在线，护航随时接单',
];
function pickDesc(i) {
  return i % 2 === 0
    ? DESC_OLD[Math.floor(i / 2) % DESC_OLD.length]
    : DESC_NEW[Math.floor(i / 2) % DESC_NEW.length];
}

function shortTag(name) {
  return String(name || '')
    .replace(/\.(mp4|mov)$/i, '')
    .replace(/^\d{4}-盼之电竞-/, '')
    .replace(/^自产-混剪-\d+-\S+?-盼之电竞-/, '')
    .replace(/[（）()]/g, '')
    .trim();
}

const JOBS = [
  {
    adv: '130483619',
    tag: '619',
    action: 180,
    bid: 5,
    delivery: 'NORMAL',
    batch: '全素材',
    targeting: { ages_range_v2: AGE_UNDER_50 },
    note: `出价 5 元 / 年龄 ≤50（${AGE_UNDER_50.join(',')}）/ 无人群包`,
  },
  {
    adv: '130483620',
    tag: '620',
    action: 190,
    bid: 200,
    delivery: 'POP',
    batch: '全素材',
    targeting: { population: POP_DELTA },
    note: '出价 200 元 / 人群包 三角洲网红 177009825 / 不限年龄',
  },
];

const ONLY = (process.argv.find((a) => a.startsWith('--accounts=')) || '').split('=')[1];
const ACCOUNT_FILTER = ONLY ? new Set(ONLY.split(',').map((s) => s.trim())) : null;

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
  console.log('  超时未结束，稍后复查');
  return null;
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);

  // 素材库（共享库，任一账户读到的是同一批）
  const raw = await api('GET', '/api/plan/assets/videos?advertiserId=130483618&force=1');
  const lib = (Array.isArray(raw) ? raw : [])
    .map((v) => ({
      photoId: String(v.id),
      name: String(v.name || '').replace(/\.mp4$/i, '').trim(),
      status: Number(v.status || 0),
    }))
    .filter((m) => m.status === 1 || m.status === 4);

  const groups = [];
  for (let i = 0; i < lib.length; i += PER_UNIT) groups.push(lib.slice(i, i + PER_UNIT));
  console.log(`素材可用 ${lib.length} 条 → 分成 ${groups.length} 组（每组 ${PER_UNIT} 条，末组 ${groups[groups.length - 1].length} 条）`);

  for (const job of JOBS) {
    if (ACCOUNT_FILTER && !ACCOUNT_FILTER.has(job.adv)) continue;
    const isSearch = job.delivery === 'SEARCH';

    const name = planName({
      tag: job.tag,
      batch: job.batch,
      bidMode: 'OCPX',
      delivery: job.delivery,
      action: job.action,
      date: DATE,
    });

    const units = groups.map((g, i) => ({
      unitName: unitNameWithMeta(name, i, shortTag(g[0].name)),
      videos: g.map((m, j) => ({ photoId: m.photoId, name: m.name, description: pickDesc(i * PER_UNIT + j) })),
    }));

    const row = {
      rowNo: 1,
      advertiserId: job.adv,
      campaignName: name,
      campaignType: 2,
      adType: isSearch ? 1 : 0,
      campaignDayBudgetYuan: PLAN_BUDGET,
      searchQuick: isSearch ? null : 1,
      searchExtend: isSearch ? 1 : null,
      campaignBidType: 0,
      unitName: name,
      bidType: 10,
      cpaBidYuan: job.bid,
      ocpxActionType: job.action,
      appId: APP.appId,
      packageId: APP.packageId,
      url: APK_URL,
      photoId: groups[0][0].photoId,
      sceneIds: isSearch ? [39] : [6],
      unitType: 4,
      beginTime: today,
      platformOs: 1,
      showMode: 2,
      materialType: 1,
      creativeName: creativeName(groups[0][0].name),
      creativeNameSameAsMaterial: true,
      actionBarText: ACTION_BAR,
      creativeCategory: CATEGORY,
      creativeTags: TAGS,
      recommendation: REC,
      clickMonitorUrl: clickUrl(`kspzdj${job.tag}`),
      targeting: job.targeting,
      ...(isSearch ? {} : { outerLoopNative: 1, ...KOL }),
      units,
    };

    console.log(
      `\n--- ${name}\n    ${job.note}｜计划预算 ${PLAN_BUDGET}｜${groups.length} 组 × ${PER_UNIT} 创意（末组 ${groups[groups.length - 1].length}）｜共 ${lib.length} 条素材`,
    );

    const t = await api('POST', '/api/plan/tasks', {
      name: `1128·${job.tag}-全素材`,
      rows: [row],
      initialStatus: 'RUNNING',
      dryRun: DRY,
    });
    if (DRY) {
      console.log(`  [DRY] 校验通过：${JSON.stringify(t).slice(0, 240)}`);
      continue;
    }
    console.log(`  任务 #${t.id} 已创建：${t.totalItems} 条目`);
    const done = await watchTask(t.id);
    if (!done || done.succeeded === 0) continue;

    // 回读核验
    await new Promise((r) => setTimeout(r, 6000));
    const ps = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'campaign' });
    const camp = (Array.isArray(ps) ? ps : ps.rows || []).find((p) => String(p.name || p.campaignName || '') === name);
    if (!camp) {
      console.log('  ⚠️ 回读不到新计划');
      continue;
    }
    const cid = String(camp.campaignId || camp.id);
    const us = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'unit', campaignId: cid });
    const ul = Array.isArray(us) ? us : us.rows || [];
    const cs = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'creative', campaignId: cid });
    const cl = Array.isArray(cs) ? cs : cs.rows || [];
    console.log(
      `  回读：${camp.name || camp.campaignName}｜${camp.putStatusText || camp.putStatus}｜预算 ${camp.dayBudgetYuan} 元｜组 ${ul.length}｜创意 ${cl.length}｜出价 ${[...new Set(ul.map((u) => u.bidYuan))].join('/')}`,
    );
    if (ul[0]) {
      const d = await api('POST', '/api/manage/structure/by-ids', {
        advertiserId: job.adv,
        level: 'unit',
        ids: [String(ul[0].unitId || ul[0].id)],
      });
      const r = (Array.isArray(d) ? d[0] : d).raw || {};
      console.log(
        `  首组定向 → population ${JSON.stringify(r.target && r.target.population)}｜ages_range_v2 ${JSON.stringify(r.target && r.target.ages_range_v2)}｜版位 ${JSON.stringify(r.scene_id)}｜cpa_bid ${r.cpa_bid}`,
      );
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
