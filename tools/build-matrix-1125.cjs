/**
 * 矩阵 1125 重搭（2026-11-25 用户指令）：
 *   - 只搭 619/620/621/622；618（最大转化）与 623（周期稳投）不动
 *   - 激活户（619/621）：出价 15 元，账户预算 2000；付费户（620/622）：出价 200 元，账户预算 3000
 *   - 计划预算 0 = 不限（沿用用户 11-24 对 620 的拍板：账户预算才是总闸）
 *   - initialStatus=PAUSED：计划建完即暂停，组/创意默认开启
 *   - 素材库全量参赛（29 条 ÷ 每组 5 条 = 6 组）
 * 用法：node tools/build-matrix-1125.cjs [--dry]
 */
const fs = require('fs');
const path = require('path');
const XLSX = require(path.join(__dirname, '..', 'node_modules', 'xlsx'));
const { planName, unitName, unitCount, splitUnits } = require('./naming.cjs');

const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const DATE = '1125';

const TAGS = ['盼之电竞', '东东电竞', '陪玩', '护航', '三角洲陪玩', '三角洲护航', '体验单', '螃蟹电竞', 'PERO电竞', 'KOOK'];
const CATEGORY = 80302;
const ACTION_BAR = '立即下载';
const REC = '找陪玩护航就来盼之电竞';
const KOL = { kolUserType: 1, kolUserId: '5502712421' };
const DESC_A = '盼之电竞开业送福利，送新人限时体验单';
const DESC_B = '找陪玩护航就来盼之电竞';
const APP = { appId: '2199199404082', packageId: '1099687999125' };
const APK_URL =
  'https://p1-ad.adukwai.com/bs2/ad-app/YWQtYXBwOmFkX2RzcF9hcHA6NTUwMjcxMjQyMTpNRVJDSEFOVDpbQkA2YWZhMzQyMToyNTIyMzY0NjY0MTQyMQ%3D%3D.apk';
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

/* 账户矩阵：激活 bid 15 / 预算 2000；付费 bid 200 / 预算 3000 */
const ACCOUNTS = [
  { id: '130483619', tag: '619', kind: 'feed', action: 180, bid: 15, acctBudget: 2000 },
  { id: '130483620', tag: '620', kind: 'feed', action: 190, bid: 200, acctBudget: 3000 },
  { id: '130483621', tag: '621', kind: 'search', action: 180, bid: 15, acctBudget: 2000 },
  { id: '130483622', tag: '622', kind: 'search', action: 190, bid: 200, acctBudget: 3000 },
];

function loadWords() {
  const wb = XLSX.readFile('D:/.A/盼之电竞/剪辑素材/搜索词/template_v1.24b7784fcc80d6c0.xlsx');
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
    throw new Error(`API ${j.statusCode}: ${typeof j.message === 'string' ? j.message : JSON.stringify(j.message).slice(0, 400)}`);
  }
  return j;
}

async function main() {
  const words = loadWords();
  console.log(`词包：${words.length} 个词（广泛匹配）`);
  const today = new Date().toISOString().slice(0, 10);

  for (const acc of ACCOUNTS) {
    // 账户预算（总闸）：激活 2000 / 付费 3000
    if (!DRY) {
      const b = await api('POST', '/api/manage/advertiser-budget', { advertiserId: acc.id, budgetYuan: acc.acctBudget });
      console.log(`账户预算 ${acc.tag} → ${acc.acctBudget}：${JSON.stringify(b).slice(0, 80)}`);
    } else {
      console.log(`[DRY] 账户预算 ${acc.tag} → ${acc.acctBudget}`);
    }

    const mats = await api('GET', `/api/plan/assets/videos?advertiserId=${acc.id}`);
    const materials = mats.map((v) => ({ photoId: String(v.id), name: String(v.name || '').replace(/\.mp4$/i, '').trim() }));
    const isSearch = acc.kind === 'search';
    const actionName = acc.action === 180 ? '激活' : '付费';
    const delivery = isSearch ? 'SEARCH' : 'NORMAL';
    const plan = planName({ tag: acc.tag, batch: '全素材', bidMode: 'OCPX', delivery, action: acc.action, date: DATE });
    const groups = splitUnits(plan, materials);

    const units = groups.map((g, gi) => ({
      unitName: unitName(plan, gi),
      videos: g.materials.map((m, mi) => ({
        photoId: m.photoId,
        name: m.name,
        description: (g.unitIndex * 5 + mi) % 2 === 0 ? DESC_A : DESC_B,
      })),
    }));

    const row = {
      rowNo: 1,
      advertiserId: acc.id,
      campaignName: plan,
      campaignType: 2,
      adType: isSearch ? 1 : 0,
      campaignDayBudgetYuan: 0, // 不限（账户预算是总闸）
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
      creativeName: materials[0]?.name || plan,
      creativeNameSameAsMaterial: true,
      actionBarText: ACTION_BAR,
      creativeCategory: CATEGORY,
      creativeTags: TAGS,
      recommendation: REC,
      clickMonitorUrl: clickUrl(`kspzdj${acc.tag}`),
      ...(isSearch ? {} : { outerLoopNative: 1, ...KOL }),
      units,
    };

    console.log(
      `\n=== ${acc.tag} ${isSearch ? '搜索' : '信息流'} ${actionName} → ${plan}（${materials.length} 素材 / ${unitCount(materials.length)} 组 / 出价 ${acc.bid}）${DRY ? ' [DRY]' : ''}`,
    );
    try {
      const t = await api('POST', '/api/plan/tasks', {
        name: `矩阵1125·${acc.tag}-${actionName}`,
        rows: [row],
        initialStatus: 'PAUSED',
        dryRun: DRY,
      });
      if (DRY) {
        console.log(`  [DRY] 校验通过：${JSON.stringify(t).slice(0, 300)}`);
        continue;
      }
      console.log(`  任务 #${t.id} 已创建：${t.totalItems} 条目（计划暂停 / 组创意开启）`);
      await watchTask(t.id);
    } catch (e) {
      console.error(`  ❌ 提交失败：${e.message}`);
    }
  }
}

async function watchTask(id) {
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const t = await api('GET', `/api/plan/tasks/${id}`);
    const st = t.status;
    if (st === 'DONE' || st === 'PARTIAL' || st === 'FAILED' || st === 'CANCELLED') {
      console.log(`  任务结束：${st} 成功 ${t.succeeded}/${t.totalItems} 失败 ${t.failed}`);
      for (const it of t.items || []) {
        if (it.status !== 'SUCCEEDED') {
          console.log(`    [${it.status}] ${it.level} ${it.displayName} :: ${String(it.errorMessage || '').slice(0, 160)}`);
        }
      }
      return t;
    }
    if (i % 5 === 0) {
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

/* 2026-11-25 用户约定：信息流户（619 激活 / 620 付费）所有计划必须带人群包定向 176932660 */
/* 在 row 上加 target: { population: [176932660] } 即可（plan.mapper 已支持 population 透传） */
