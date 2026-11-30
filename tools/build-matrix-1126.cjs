/**
 * 矩阵 1126 重搭（2026-11-26 用户指令）
 *
 *   - 只重搭 619/620/621/622；618（最大转化）、623（周期稳投）不动
 *   - 出价：激活户 15 元 / 付费户 200 元（OCPX，bid_type=10）
 *   - 预算：每个计划 500 元/天；账户总预算 1000 元
 *   - 版位：信息流 [6] / 搜索 [39]，搜索户灌「快手搜索词.xlsx」500 词（广泛匹配）
 *   - 人群包：信息流户（619/620）挂 176932660（target.population）
 *   - 建完即暂停（PAUSED），今晚 19:50 由定时任务开、23:58 关
 *   - 广告语文案：每组 5 条创意 = 3 条新文案 + 2 条沿用上一批（对比测试，不重复）
 *
 * 用法：node tools/build-matrix-1126.cjs [--dry]
 */
const path = require('path');
const XLSX = require(path.join(__dirname, '..', 'node_modules', 'xlsx'));
const { planName, unitName, unitCount, splitUnits, creativeName } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1126';

const TAGS = ['盼之电竞', '东东电竞', '陪玩', '护航', '三角洲陪玩', '三角洲护航', '体验单', '螃蟹电竞', 'PERO电竞', 'KOOK'];
const CATEGORY = 80302;
const ACTION_BAR = '立即下载';
const REC = '找陪玩护航就来盼之电竞';
const KOL = { kolUserType: 1, kolUserId: '5502712421' };
const APP = { appId: '2199199404082', packageId: '1099687999125' };
const POP_ID = 176932660;
const APK_URL =
  'https://p1-ad.adukwai.com/bs2/ad-app/YWQtYXBwOmFkX2RzcF9hcHA6NTUwMjcxMjQyMTpNRVJDSEFOVDpbQkA2YWZhMzQyMToyNTIyMzY0NjY0MTQyMQ%3D%3D.apk';
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

/* 文案池：OLD = 上一批沿用（1125 在跑的两条），NEW = 本轮新写的 6 条 */
const DESC_OLD = ['盼之电竞开业送福利，送新人限时体验单', '找陪玩护航就来盼之电竞'];
const DESC_NEW = [
  '三角洲陪玩护航，认证大神一口价',
  '缺队友？护航陪玩随叫随到',
  '上千场大神带队，陪你上分',
  '账号交易走担保流程，放心下单',
  '新人首单立减，先试一单',
  '深夜也在线，护航随时接单',
];

const ACCOUNTS = [
  { id: '130483619', tag: '619', kind: 'feed', action: 180, bid: 15, pop: true },
  { id: '130483620', tag: '620', kind: 'feed', action: 190, bid: 200, pop: true },
  { id: '130483621', tag: '621', kind: 'search', action: 180, bid: 15, pop: false },
  { id: '130483622', tag: '622', kind: 'search', action: 190, bid: 200, pop: false },
];

const PLAN_BUDGET = 500;
const ACCT_BUDGET = 1000;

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

/** 每组 5 条创意：奇数位（1/3）沿用旧文案，偶数位（0/2/4）用新文案 —— 约 40% 沿用 / 60% 更新 */
function pickDesc(unitIndex, videoIndex) {
  const gi = unitIndex * 5 + videoIndex;
  if (gi % 2 === 1) return DESC_OLD[Math.floor(gi / 2) % DESC_OLD.length];
  return DESC_NEW[Math.floor(gi / 2) % DESC_NEW.length];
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
    throw new Error(`API ${j.statusCode}: ${typeof j.message === 'string' ? j.message : JSON.stringify(j.message).slice(0, 400)}`);
  }
  return j;
}

async function main() {
  const words = loadWords();
  console.log(`搜索词包：${words.length} 个（广泛匹配 3）｜计划预算 ${PLAN_BUDGET}/天｜账户预算 ${ACCT_BUDGET}`);
  const today = new Date().toISOString().slice(0, 10);

  for (const acc of ACCOUNTS) {
    if (!DRY) {
      const b = await api('POST', '/api/manage/advertiser-budget', { advertiserId: acc.id, budgetYuan: ACCT_BUDGET });
      console.log(`账户预算 ${acc.tag} → ${ACCT_BUDGET}：${JSON.stringify(b).slice(0, 80)}`);
    }

    const mats = await api('GET', `/api/plan/assets/videos?advertiserId=${acc.id}`);
    const materials = mats.map((v) => ({ photoId: String(v.id), name: String(v.name || '').replace(/\.mp4$/i, '').trim() }));
    const isSearch = acc.kind === 'search';
    const actionName = acc.action === 180 ? '激活' : '付费';
    const plan = planName({ tag: acc.tag, batch: '全素材', bidMode: 'OCPX', delivery: isSearch ? 'SEARCH' : 'NORMAL', action: acc.action, date: DATE });
    const groups = splitUnits(plan, materials);

    const units = groups.map((g) => ({
      unitName: unitName(plan, g.unitIndex),
      videos: g.materials.map((m, mi) => ({
        photoId: m.photoId,
        name: m.name,
        description: pickDesc(g.unitIndex, mi),
      })),
    }));

    const row = {
      rowNo: 1,
      advertiserId: acc.id,
      campaignName: plan,
      campaignType: 2,
      adType: isSearch ? 1 : 0,
      campaignDayBudgetYuan: PLAN_BUDGET,
      searchQuick: isSearch ? null : 1,
      searchExtend: isSearch ? 1 : null,
      searchKeywords: isSearch ? words : null,
      searchMatchType: isSearch ? 3 : null,
      campaignBidType: 0,
      unitName: plan,
      bidType: 10,
      cpaBidYuan: acc.bid,
      ocpxActionType: acc.action,
      appId: APP.appId,
      packageId: APP.packageId,
      url: APK_URL,
      photoId: materials[0]?.photoId,
      sceneIds: isSearch ? [39] : [6],
      unitType: 4,
      beginTime: today,
      platformOs: 1,
      showMode: 2,
      materialType: 1,
      creativeName: creativeName(materials[0]?.name || plan),
      creativeNameSameAsMaterial: true,
      actionBarText: ACTION_BAR,
      creativeCategory: CATEGORY,
      creativeTags: TAGS,
      recommendation: REC,
      clickMonitorUrl: clickUrl(`kspzdj${acc.tag}`),
      ...(acc.pop ? { targeting: { population: [POP_ID] } } : {}),
      ...(isSearch ? {} : { outerLoopNative: 1, ...KOL }),
      units,
    };

    console.log(
      `\n=== ${acc.tag} ${isSearch ? '搜索' : '信息流'} ${actionName} → ${plan}\n    素材 ${materials.length} / ${unitCount(materials.length)} 组 / 出价 ${acc.bid} / 计划预算 ${PLAN_BUDGET}${acc.pop ? ' / 人群包 ' + POP_ID : ''}${DRY ? ' [DRY]' : ''}`,
    );
    try {
      const t = await api('POST', '/api/plan/tasks', {
        name: `矩阵1126·${acc.tag}-${actionName}`,
        rows: [row],
        initialStatus: 'PAUSED',
        dryRun: DRY,
      });
      if (DRY) {
        console.log(`  [DRY] 校验通过：${JSON.stringify(t).slice(0, 260)}`);
        continue;
      }
      console.log(`  任务 #${t.id} 已创建：${t.totalItems} 条目（计划暂停）`);
      await watchTask(t.id);
    } catch (e) {
      console.error(`  ❌ 提交失败：${e.message}`);
    }
  }
}

async function watchTask(id) {
  for (let i = 0; i < 900; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const t = await api('GET', `/api/plan/tasks/${id}`);
    const st = t.status;
    if (st === 'DONE' || st === 'PARTIAL' || st === 'FAILED' || st === 'CANCELLED') {
      console.log(`  任务结束：${st} 成功 ${t.succeeded}/${t.totalItems} 失败 ${t.failed}`);
      for (const it of t.items || []) {
        if (it.status !== 'SUCCEEDED') console.log(`    [${it.status}] ${it.level} ${it.displayName} :: ${String(it.errorMessage || '').slice(0, 160)}`);
      }
      return t;
    }
    if (i % 8 === 0) {
      const counts = {};
      for (const it of t.items || []) counts[it.status] = (counts[it.status] || 0) + 1;
      console.log(`  ... ${JSON.stringify(counts)}`);
    }
  }
  console.log('  超时未结束，稍后用任务接口复查');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
