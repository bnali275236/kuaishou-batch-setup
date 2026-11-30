/**
 * 矩阵 1127 —— 五个计划（用户 2026-11-27 18:18 指令）
 *
 *   619 信息流·激活  → 2 个计划
 *     ① 阶梯出价 4-8：5 组，组1=4元 … 组5=8元，年龄 18-35（不挂人群包），
 *        素材 = 历史激活量 Top5，每组 1 条创意
 *     ② 人群包：177009825 + 177009874，出价 15，素材 = 名字含「活动/美女陪玩」，6 组 × 1 创意
 *   620 信息流·付费  → 1 个计划：出价 220，同两个人群包，6 组 × 1 创意
 *   621 搜索·激活    → 1 个计划：出价 15，素材含「活动/美女陪玩」，6 组 × 1 创意
 *   622 搜索·付费    → 1 个计划：出价 250，同上
 *
 *   每个计划预算 500 元/天；每个账户预算 1000 元/天；
 *   长期投放 = 不传 end_time / schedule_time（平台即全天不限时段）。
 *
 * 阶梯出价怎么落：任务引擎的 units 只覆盖组名与素材，组出价取行级 cpa_bid。
 * 所以先按 15 元建（已验证可建），建完回读组 ID 再逐组改到 4/5/6/7/8
 * （unit-bid 批量传多组会 500000，必须串行）。
 *
 * 用法：node tools/build-matrix-1127.cjs [--dry] [--accounts=130483619]
 */
const path = require('path');
const XLSX = require(path.join(__dirname, '..', 'node_modules', 'xlsx'));
const { planName, unitNameWithMeta, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1127';
const AGE_V2 = ['18', '24', '31']; // = 18-35 岁（31 档就是 31-35）
const POPS = ['177009825', '177009874']; // 三角洲网红 / 电竞俱乐部粉丝人群
const PLAN_BUDGET = 500;
const ACCT_BUDGET = 1000;

/** 历史激活量 Top5（本地素材报表 2026-09-23 ~ 11-27 汇总） */
const TOP5 = [
  { photoId: '5198561562074839652', hit: 45 },
  { photoId: '5255982455203158163', hit: 30 },
  { photoId: '5248382631974892836', hit: 25 },
  { photoId: '5206724336744539247', hit: 25 },
  { photoId: '5257671305499968743', hit: 20 },
];

const HOT_MAT = /活动|美女陪玩/;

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

/** 广告语对比：偶数位沿用历史文案，奇数位换新角度（不重复堆同一句） */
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

/** 组名标记：素材名去掉日期批次前缀，短到能塞进组名 */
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
    kind: 'feed',
    action: 180,
    plans: [
      {
        mode: 'ladder',
        batch: '历史爆款',
        delivery: 'NORMAL',
        bidCreate: 15, // 建完调成 4-8
        age: AGE_V2,
        population: null,
        note: '阶梯出价 4-8 / 年龄 18-35 / Top5 素材 5 组各 1 创意',
      },
      {
        mode: 'hot',
        batch: '活动陪玩',
        delivery: 'POP',
        bid: 15,
        population: POPS,
        note: '人群包 177009825+177009874 / 活动+美女陪玩',
      },
    ],
  },
  {
    adv: '130483620',
    tag: '620',
    kind: 'feed',
    action: 190,
    plans: [
      {
        mode: 'hot',
        batch: '活动陪玩',
        delivery: 'POP',
        bid: 220,
        population: POPS,
        note: '人群包 177009825+177009874 / 活动+美女陪玩',
      },
    ],
  },
  {
    adv: '130483621',
    tag: '621',
    kind: 'search',
    action: 180,
    plans: [
      { mode: 'hot', batch: '活动陪玩', delivery: 'SEARCH', bid: 15, note: '搜索 / 活动+美女陪玩' },
    ],
  },
  {
    adv: '130483622',
    tag: '622',
    kind: 'search',
    action: 190,
    plans: [
      { mode: 'hot', batch: '活动陪玩', delivery: 'SEARCH', bid: 250, note: '搜索 / 活动+美女陪玩' },
    ],
  },
];

const ONLY = (process.argv.find((a) => a.startsWith('--accounts=')) || '').split('=')[1];
const ACCOUNT_FILTER = ONLY ? new Set(ONLY.split(',').map((s) => s.trim())) : null;

function loadWords() {
  const wb = XLSX.readFile('D:/.A/盼之电竞/剪辑素材/搜索词/快手搜索词.xlsx');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['关键词上传'], { header: 1 });
  const words = [];
  for (const r of rows.slice(1)) {
    const w = String(r[0] || '').trim();
    if (!w || w.includes('示例') || w.startsWith('注意') || w.startsWith('关键词')) continue;
    if (w.length > 20) continue;
    words.push(w);
  }
  return [...new Set(words)];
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

async function taskPost(row, name) {
  const t = await api('POST', '/api/plan/tasks', {
    name,
    rows: [row],
    initialStatus: 'RUNNING',
    dryRun: DRY,
  });
  if (DRY) {
    console.log(`  [DRY] 校验通过：${JSON.stringify(t).slice(0, 200)}`);
    return null;
  }
  console.log(`  任务 #${t.id} 已创建：${t.totalItems} 条目`);
  return await watchTask(t.id);
}

async function watchTask(id) {
  for (let i = 0; i < 1200; i++) {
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
  console.log('  超时未结束，稍后用任务接口复查');
  return null;
}

/** 建完回读该计划的组，按组名末尾标记把出价改到阶梯值 */
async function applyLadderBids(adv, campaignName, ladder) {
  const ps = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'campaign' });
  const list = Array.isArray(ps) ? ps : ps.rows || [];
  const campaign = list.find((p) => String(p.campaignName || p.name || '') === campaignName);
  if (!campaign) {
    console.log(`  ⚠️ 回读不到计划 ${campaignName}，跳过阶梯调价`);
    return;
  }
  const cid = String(campaign.campaignId || campaign.id);
  const us = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'unit', campaignId: cid });
  const units = Array.isArray(us) ? us : us.rows || [];
  console.log(`  回读到 ${units.length} 个组，开始逐组调价`);
  for (const u of units) {
    const nm = String(u.unitName || u.name || '');
    const m = /-(\d+)元$/.exec(nm);
    if (!m) {
      console.log(`    ? ${nm} 组名无可识别出价标记，跳过`);
      continue;
    }
    const bid = Number(m[1]);
    const uid = String(u.unitId || u.id);
    try {
      await api('POST', '/api/manage/unit-bid', { advertiserId: adv, unitIds: [uid], bidYuan: bid });
      console.log(`    ${nm} → ${bid} 元`);
    } catch (e) {
      console.log(`    ❌ ${nm} 调价失败：${e.message.slice(0, 140)}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  await new Promise((r) => setTimeout(r, 6000));
  const us2 = await api('POST', '/api/manage/structure', { advertiserId: adv, level: 'unit', campaignId: cid });
  const back = (Array.isArray(us2) ? us2 : us2.rows || []).map((u) => `${String(u.unitName || '').slice(-10)}=${u.bidYuan}`);
  console.log(`  回读出价：${back.join(' | ')}`);
}

async function main() {
  const words = loadWords();
  const today = new Date().toISOString().slice(0, 10);
  console.log(
    `1127 搭建｜计划预算 ${PLAN_BUDGET}/天｜账户预算 ${ACCT_BUDGET}｜搜索词 ${words.length}｜${DRY ? '[DRY]' : '正式'}`,
  );

  for (const job of JOBS) {
    if (ACCOUNT_FILTER && !ACCOUNT_FILTER.has(job.adv)) continue;

    const raw = await api('GET', `/api/plan/assets/videos?advertiserId=${job.adv}&force=1`);
    const lib = (Array.isArray(raw) ? raw : []).map((v) => ({
      photoId: String(v.id),
      name: String(v.name || '').replace(/\.mp4$/i, '').trim(),
      status: Number(v.status || 0),
      uploadTime: String(v.uploadTime || ''),
    }));
    const usable = lib.filter((m) => m.status === 1 || m.status === 4);
    const byId = new Map(usable.map((m) => [m.photoId, m]));

    // 活动 / 美女陪玩素材：新素材优先（上传时间倒序），保证用的是最新批
    const hot = usable
      .filter((m) => HOT_MAT.test(m.name))
      .sort((a, b) => b.uploadTime.localeCompare(a.uploadTime));

    console.log(`\n### ${job.tag} ${job.kind === 'search' ? '搜索' : '信息流'}·${job.action === 180 ? '激活' : '付费'}｜素材库可用 ${usable.length}｜活动+陪玩 ${hot.length}`);

    for (const plan of job.plans) {
      const isSearch = job.kind === 'search';
      let picks;
      if (plan.mode === 'ladder') {
        picks = TOP5.map((t) => {
          const m = byId.get(t.photoId);
          if (!m) console.log(`  ⚠️ Top${t.hit} 素材 ${t.photoId} 不在可用库，跳过该组`);
          return m ? { ...m, meta: undefined } : null;
        }).filter(Boolean);
      } else {
        picks = hot.map((m) => ({ ...m, meta: shortTag(m.name) }));
      }
      if (!picks.length) {
        console.log('  ❌ 没有可用素材，跳过该计划');
        continue;
      }

      const name = planName({
        tag: job.tag,
        batch: plan.batch,
        bidMode: 'OCPX',
        delivery: plan.delivery,
        action: job.action,
        date: DATE,
      });

      const units = picks.map((m, i) => ({
        unitName: unitNameWithMeta(name, i, plan.mode === 'ladder' ? `${4 + i}元` : m.meta),
        videos: [{ photoId: m.photoId, name: m.name, description: pickDesc(i) }],
      }));

      const bidCreate = plan.mode === 'ladder' ? plan.bidCreate : plan.bid;

      const row = {
        rowNo: 1,
        advertiserId: job.adv,
        campaignName: name,
        campaignType: 2,
        adType: isSearch ? 1 : 0,
        campaignDayBudgetYuan: PLAN_BUDGET,
        searchQuick: isSearch ? null : 1,
        searchExtend: isSearch ? 1 : null,
        searchKeywords: isSearch ? words : null,
        searchMatchType: isSearch ? 3 : null,
        campaignBidType: 0,
        unitName: name,
        bidType: 10,
        cpaBidYuan: bidCreate,
        ocpxActionType: job.action,
        appId: APP.appId,
        packageId: APP.packageId,
        url: APK_URL,
        photoId: picks[0].photoId,
        sceneIds: isSearch ? [39] : [6],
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
        clickMonitorUrl: clickUrl(`kspzdj${job.tag}`),
        targeting: plan.mode === 'ladder' ? { ages_range_v2: plan.age } : { population: plan.population },
        ...(isSearch ? {} : { outerLoopNative: 1, ...KOL }),
        units,
      };

      console.log(
        `\n--- ${name}\n    ${plan.note}\n    ${picks.length} 组 × 1 创意｜建价 ${bidCreate}｜计划预算 ${PLAN_BUDGET}｜${isSearch ? '搜索[39] 灌词' : '信息流[6]'}${isSearch ? '' : plan.population ? ' 人群包 ' + plan.population.join('+') : ' 年龄 18-35'}`,
      );
      const t = await taskPost(row, `矩阵${DATE}·${job.tag}-${plan.batch}`);
      if (!DRY && plan.mode === 'ladder' && t && t.succeeded > 0) {
        await applyLadderBids(job.adv, name, 4);
      }
    }

    // 账户日预算统一 1000
    if (!DRY) {
      try {
        const r = await api('POST', '/api/manage/advertiser-budget', { advertiserId: job.adv, budgetYuan: ACCT_BUDGET });
        const g = await api('POST', '/api/manage/advertiser-budget/get', { advertiserId: job.adv });
        console.log(`  ${job.tag} 账户预算 → ${JSON.stringify(g).slice(0, 120)}`);
      } catch (e) {
        console.log(`  ❌ ${job.tag} 账户预算设置失败：${e.message.slice(0, 160)}`);
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
