/**
 * 把 1125 新增的 3 条素材追加到各账户 1125 在投组（619/620/621/622）
 * 共享视频库：素材只在 618 上传一次，photo_id 跨户通用
 * 用法：node tools/topup-1125-new.cjs [--dry] [--adv 130483619]
 */
const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const onlyIdx = process.argv.indexOf('--adv');
const ONLY = onlyIdx >= 0 ? process.argv[onlyIdx + 1].split(',') : null;

const NEW_MATS = [
  { photoId: '5254575080820094130', name: '1125-盼之电竞-AI真人口播-1' },
  { photoId: '5226990534972713462', name: '1125-盼之电竞-AI真人口播-2' },
  { photoId: '5203628109693625010', name: '1125-盼之电竞-活动-1' },
];

const DESC = ['盼之电竞开业送福利，送新人限时体验单', '找陪玩护航就来盼之电竞'];
const TAGS = ['盼之电竞', '东东电竞', '陪玩', '护航', '三角洲陪玩', '三角洲护航', '体验单', '螃蟹电竞', 'PERO电竞', 'KOOK'];
const clickUrl = (tag) =>
  `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=${tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`;

const ACCOUNTS = [
  { id: '130483619', tag: '619', feed: true },
  { id: '130483620', tag: '620', feed: true },
  { id: '130483621', tag: '621', feed: false },
  { id: '130483622', tag: '622', feed: false },
];

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(180000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(JSON.stringify(j.message).slice(0, 300));
  return j;
}

(async () => {
  for (const acc of ACCOUNTS) {
    if (ONLY && !ONLY.includes(acc.id)) continue;
    const units = await api('POST', '/api/manage/structure', { advertiserId: acc.id, level: 'unit' });
    const running = units.filter((u) => String(u.name || '').includes('1125') && u.putStatusText === '投放中');
    const creatives = await api('POST', '/api/manage/structure', { advertiserId: acc.id, level: 'creative' });
    const countByUnit = {};
    const haveByUnit = {};
    for (const c of creatives) {
      const uid = String(c.unitId || '');
      countByUnit[uid] = (countByUnit[uid] || 0) + 1;
      (haveByUnit[uid] ??= new Set()).add(String(c.raw?.photo_id || ''));
    }
    console.log(`\n=== ${acc.tag} 在投组 ${running.length}`);
    for (const u of running) {
      const uid = String(u.unitId || u.id);
      const existing = haveByUnit[uid] || new Set();
      const todo = NEW_MATS.filter((m) => !existing.has(m.photoId));
      const cur = countByUnit[uid] || 0;
      if (!todo.length) { console.log(`  ${uid}：3 条已在组内，跳过`); continue; }
      if (cur + todo.length > 15) { console.log(`  ${uid}：创意数 ${cur}+${todo.length} 超上限 15，跳过`); continue; }
      const items = todo.map((m, i) => ({
        photoId: m.photoId,
        name: m.name,
        description: DESC[i % 2],
        actionBarText: '立即下载',
        clickTrackUrl: clickUrl(`kspzdj${acc.tag}`),
        fields: {
          creative_category: 80302,
          creative_tag: TAGS,
          recommendation: '找陪玩护航就来盼之电竞',
          ...(acc.feed ? { outer_loop_native: 1, kol_user_type: 1, kol_user_id: 5502712421 } : {}),
        },
      }));
      if (DRY) { console.log(`  [DRY] ${uid}：${cur} → ${cur + todo.length} 条（+${todo.length}）`); continue; }
      try {
        const r = await api('POST', '/api/manage/creative-create', { advertiserId: acc.id, unitId: uid, items });
        const ok = r.filter((x) => x.ok).length;
        console.log(`  ${uid}：${cur} → ${cur + ok} 条（成功 ${ok}/${items.length}）`);
        for (const x of r) if (!x.ok) console.log(`    ❌ ${x.photoId} :: ${String(x.error).slice(0, 160)}`);
      } catch (e) {
        console.log(`  ${uid} ❌ ${e.message}`);
      }
    }
  }
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
