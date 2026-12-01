/**
 * 1201 四户搭建：复刻 11-30 第一批（1130）结构，**唯一变量＝投放时段改全天**。
 *
 *   619 信息流·激活  出价 15 元  版位 [6]   人群包 177032899
 *   620 信息流·付费  出价 300 元 版位 [6]   人群包 177032899
 *   621 搜索·激活    出价 15 元  版位 [39]  人群包 177032899（建完灌 500 词）
 *   622 搜索·付费    出价 300 元 版位 [39]  人群包 177032899（建完灌 500 词）
 *
 * 为什么这么搭（11-30 两批的对照结果）：
 *   PZ619-…-1130（带人群包 177032899，时段 18:00-01:00）→ 消耗 0
 *   PZ619-…-1130M（无人群包，其余相同）           → 消耗 550 / 注册 15
 *   即：人群包是卡量主因，但当时只跑了 8 小时（18:00-01:00）的窄时段。
 *   本批保留人群包、把时段放开到全天，验证「白天是否有量」——
 *   若仍为 0，则人群包 177032899 本身无量，需换包或去掉；若有量，说明此前只是时段问题。
 *
 * 结构：每户 1 个计划 · 素材数即组数 · 每组 1 条创意（1 组 1 素材）
 * 预算：计划 500 / 天，账户 1000 / 天
 *
 * 广告语埋点：9 条文案（历史 2 + 新增 7），每户内**随机打乱**后与组一一对应，
 *   组名尾部带文案编号 -C1..-C9，映射落 .runtime/wording-1201.json，
 *   并由服务端「创建即入库」写入本地 CreativeAttribute（可按广告语拆数）。
 *
 * 用法：node tools/build-1201.cjs [--dry] [--accounts=130483619]
 */
const fs = require('fs');
const path = require('path');
const XLSX = require(path.join(__dirname, '..', 'node_modules/xlsx'));
const { planName, unitNameWithMeta, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1201';
const PLAN_BUDGET = 500;
const ACCT_BUDGET = 1000;
const POP = ['177032899'];

/** 投放时段：长期投放 / 不限时段 → 168 位全 1（7×24 全开）。 */
const SCHEDULE = '1'.repeat(168);

/** 应用商店（app_store 枚举）。2026-11-30 实测：xiaomi 已被平台下线
 *  （报 401000「小米应用商店直投已下线，请取消勾选小米」），故剔除。 */
const STORES = ['huawei', 'oppo', 'vivo', 'meizu', 'smartisan', 'honor'];

/** 广告语：历史 2 条 + 本次新增 7 条 = 9 条（正好一组建一条） */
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
/** ⚠️ 2026-11-30 21:25：packageId 1099687999125 = v1.0.4 已过期，建组报 401000「请使用最新版本【1.0.5】」。
 *  最新包 = 1099688307761（v1.0.5）。1130 原计划的组实际就落在 1099688307761 上。 */
const APP = { appId: '2199199404082', packageId: '1099688307761' };
const APK_URL =
  'https://p1-ad.adukwai.com/bs2/ad-app/YWQtYXBwOmFkX2RzcF9hcHA6NTUwMjcxMjQyMTpNRVJDSEFOVDpbQkA2YWZhMzQyMToyNTIyMzY0NjY0MTQyMQ%3D%3D.apk';
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

const JOBS = [
  // 出价沿用 11-30 晚你手动提过的值（人群包下 6 元/200 元完全不出量，已提到 15/300）
  { adv: '130483619', tag: '619', action: 180, bid: 15, delivery: 'NORMAL', scene: [6] },
  { adv: '130483620', tag: '620', action: 190, bid: 300, delivery: 'NORMAL', scene: [6] },
  { adv: '130483621', tag: '621', action: 180, bid: 15, delivery: 'SEARCH', scene: [39] },
  { adv: '130483622', tag: '622', action: 190, bid: 300, delivery: 'SEARCH', scene: [39] },
];

const ONLY = (process.argv.find((a) => a.startsWith('--accounts=')) || '').split('=')[1];
const ACCOUNT_FILTER = ONLY ? new Set(ONLY.split(',').map((s) => s.trim())) : null;

/** 可复现的洗牌（同一户每次跑同一顺序，便于对账） */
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

function loadWords() {
  const wb = XLSX.readFile('D:/.A/盼之电竞/剪辑素材/搜索词/快手搜索词.xlsx');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['关键词上传'], { header: 1 });
  const out = [];
  for (const r of rows.slice(1)) {
    const w = String(r[0] || '').trim();
    if (!w || w.includes('示例') || w.startsWith('注意') || w.startsWith('关键词')) continue;
    if (w.length > 20) continue;
    out.push({ word: w, matchType: 3 });
  }
  return [...new Map(out.map((x) => [x.word, x])).values()];
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);

  // 素材库：共享库，只取「活动」+「美女陪玩」，且已可用（status 1/4）
  const raw = await api('GET', '/api/plan/assets/videos?advertiserId=130483618&force=1');
  const lib = (Array.isArray(raw) ? raw : [])
    .map((v) => ({
      photoId: String(v.id),
      name: String(v.name || '').replace(/\.mp4$/i, '').trim(),
      status: Number(v.status || 0),
    }))
    .filter((m) => (m.status === 1 || m.status === 4) && /活动|美女陪玩/.test(m.name));

  console.log(`可用素材 ${lib.length} 条（活动 / 美女陪玩）：`);
  lib.forEach((m) => console.log(`  · ${m.name}  ${m.photoId}`));

  if (lib.length !== WORDINGS.length) {
    console.log(
      `\n⚠️ 素材 ${lib.length} 条 ≠ 文案 ${WORDINGS.length} 条，文案按轮转复用（不影响埋点，组名仍带 C 编号）`,
    );
  }

  // 埋点表：文案编号 → 文案内容，落到文件
  const mapPath = path.join(__dirname, '..', '.runtime', 'wording-1201.json');
  const mapOut = { date: DATE, wordings: WORDINGS, plans: {} };

  for (const job of JOBS) {
    if (ACCOUNT_FILTER && !ACCOUNT_FILTER.has(job.adv)) continue;
    const isSearch = job.delivery === 'SEARCH';

    const name = planName({ tag: job.tag, batch: '活动', bidMode: 'OCPX', delivery: job.delivery, action: job.action, date: DATE });

    // 文案打乱：每户不同，让同一文案落到不同素材上
    const order = shuffle(WORDINGS, `w1201-${job.tag}`);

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
      targeting: { population: POP },
      scheduleTime: SCHEDULE,
      useAppMarket: 1,
      appStores: STORES,
      ...(isSearch ? {} : { outerLoopNative: 1, ...KOL }),
      units,
    };

    console.log(`\n--- ${name}`);
    console.log(
      `    ${job.tag} 出价 ${job.bid} 元｜${isSearch ? '搜索[39]' : '信息流[6]'}｜人群包 ${POP.join('+')}｜计划预算 ${PLAN_BUDGET}｜${units.length} 组 × 1 素材｜时段 全天 0-24｜商店 ${STORES.length} 个`,
    );
    for (const x of mapping)
      console.log(`    ${unitNameWithMeta(name, x.idx, x.w.id)}  ←  ${x.m.name}  ｜  ${x.w.id}: ${x.w.text}`);

    mapOut.plans[job.tag] = {
      plan: name,
      adv: job.adv,
      bid: job.bid,
      units: mapping.map((x) => ({ unit: unitNameWithMeta(name, x.idx, x.w.id), material: x.m.name, photoId: x.m.photoId, wordingId: x.w.id, wording: x.w.text })),
    };

    const t = await api('POST', '/api/plan/tasks', {
      name: `1201·${job.tag}-活动素材`,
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

    // 账户预算
    try {
      await api('POST', '/api/manage/advertiser-budget', { advertiserId: job.adv, budgetYuan: ACCT_BUDGET });
      console.log(`  账户预算已设为 ${ACCT_BUDGET} 元`);
    } catch (e) {
      console.log(`  ⚠️ 账户预算设置失败：${String(e.message).slice(0, 120)}`);
    }

    // 回读
    await new Promise((r) => setTimeout(r, 6000));
    const ps = await api('POST', '/api/manage/structure', { advertiserId: job.adv, level: 'campaign' });
    const camp = (Array.isArray(ps) ? ps : ps.rows || []).find((p) =>
      String(p.name || p.campaignName || '').startsWith(name),
    );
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
      `  回读：${camp.putStatusText || camp.putStatus}｜预算 ${camp.dayBudgetYuan} 元｜组 ${ul.length}｜创意 ${cl.length}｜出价 ${[...new Set(ul.map((u) => u.bidYuan))].join('/')}`,
    );

    // 搜索户灌词
    if (isSearch && ul.length) {
      const words = loadWords();
      let ok = 0;
      let bad = 0;
      for (const u of ul) {
        const uid = String(u.unitId || u.id);
        try {
          const r = await api('POST', '/api/manage/word-create', {
            advertiserId: job.adv,
            unitId: uid,
            campaignId: cid,
            words,
          });
          if (r.successCount) ok += 1;
          else bad += 1;
          console.log(`    灌词 ${u.name || uid}：${r.successCount}/${r.total}`);
        } catch (e) {
          bad += 1;
          console.log(`    灌词失败 ${u.name || uid}：${String(e.message).slice(0, 120)}`);
        }
      }
      console.log(`  灌词汇总：成功组 ${ok} / 失败组 ${bad}（每组 ${words.length} 词）`);
    }
  }

  if (!DRY) {
    fs.writeFileSync(mapPath, JSON.stringify(mapOut, null, 2), 'utf-8');
    console.log(`\n埋点表已保存：${mapPath}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
