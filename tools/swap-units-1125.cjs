/**
 * 词包换血·换组方案 2026-11-25：
 * 平台词包上限 500（暂停词也占名额）且无删词接口 → 旧组无法加俱乐部词。
 * 方案：每个 1125 搜索组克隆建新组（B 组，put_status=2 暂停）→ 灌新词包（400 业务词 + 49 俱乐部词）→ 重建同款创意 → 全部就绪后旧组暂停、新组开启。
 * 用法：node tools/swap-units-1125.cjs [--dry] [--cutover] [--units id1,id2]
 *   默认只做「建新组+词+创意」；--cutover 执行新旧切换（旧组暂停/新组开启）。
 */
const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');
const CUTOVER = process.argv.includes('--cutover');
const onlyIdx = process.argv.findIndex((a) => a === '--units');
const ONLY = onlyIdx >= 0 ? process.argv[onlyIdx + 1].split(',') : null;
const startIdx = process.argv.findIndex((a) => a === '--start');
const START_SEQ = startIdx >= 0 ? Number(process.argv[startIdx + 1]) : null;
const packIdx = process.argv.findIndex((a) => a === '--pack');
const PACK_FILE = packIdx >= 0 ? process.argv[packIdx + 1] : null; // JSON: [{word, mt:'精确匹配'|'短语匹配'|'广泛匹配'}]
const MT_MAP = { '精确匹配': 1, '短语匹配': 2, '广泛匹配': 3 };

const ACCOUNTS = [
  { adv: '130483621', tag: '621', units: ['45717393223', '45717391151', '45717389473', '45717387218', '45717385621', '45717383981'] },
  { adv: '130483622', tag: '622', units: ['45717452022', '45717450147', '45717448009', '45717446336', '45717444594', '45717442631'] },
];

const TRADE_RE = /(交易|买卖|出售|回收|购买|寄售|估值|估价|租号|买号|卖号|5173|DD373|交易猫|闲鱼|转转|转卖|代售)/;
const CLUB_WORDS = [
  '无畏契约EDG', '无畏契约EDG战队', '无畏契约BLG', '无畏契约BLG战队', '无畏契约AG', '无畏契约AG战队',
  '无畏契约FPX', '无畏契约FPX战队', '无畏契约JDG', '无畏契约JDG战队', '无畏契约TE', '无畏契约TE战队',
  '无畏契约TEC', '无畏契约TEC战队', '无畏契约TYLOO', '无畏契约天禄', '无畏契约狼队', '狼队无畏契约',
  '无畏契约XLG', '无畏契约XLG战队', '无畏契约NOVA', '无畏契约NOVA战队', '无畏契约DRG', '无畏契约DRG战队',
  '三角洲白鲨', '三角洲白鲨战队', '三角洲eStar', 'eStar战队', '三角洲JAG', '三角洲JAG战队',
  '三角洲JXG', '三角洲JXG战队', '三角洲KSG', '三角洲KSG战队', '三角洲狼队', '三角洲LGD', '杭州LGD',
  '三角洲OA', '三角洲OA战队', '三角洲Q9', '情久战队', '三角洲RSG', '三角洲RSG战队',
  '三角洲SYG', '三角洲SYG战队', '三角洲WBG', '三角洲WBG战队',
  '野人电竞', '野人电竞俱乐部',
];
const DESC = ['盼之电竞开业送福利，送新人限时体验单', '找陪玩护航就来盼之电竞'];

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

/** 状态表：unitId -> {raw, creatives[], words[]}。--units 指定 ID 时按 ID 从全部组里挑 */
async function collect(acc) {
  const units = await api('POST', '/api/manage/structure', { advertiserId: acc.adv, level: 'unit' });
  const want = ONLY && ONLY.length ? ONLY : acc.units;
  const mine = units.filter((u) => want.includes(String(u.unitId || u.id)));
  const creatives = await api('POST', '/api/manage/structure', { advertiserId: acc.adv, level: 'creative' });
  const map = new Map();
  for (const u of mine) {
    const uid = String(u.unitId || u.id);
    const cs = creatives.filter((c) => String(c.unitId) === uid);
    const words = await api('POST', '/api/manage/word-list', { advertiserId: acc.adv, unitId: uid });
    map.set(uid, { raw: u.raw, name: u.name, creatives: cs, words });
  }
  return map;
}

(async () => {
  for (const acc of ACCOUNTS) {
    console.log(`\n######## ${acc.tag} ########`);
    const map = await collect(acc);
    // 新组名延续编号：找旧组最大序号
    const seqs = [...map.values()].map((u) => {
      const m = u.name.match(/-(\d{2})$/);
      return m ? Number(m[1]) : 0;
    });
    let nextSeq = START_SEQ ?? (Math.max(...seqs, 0) + 1);
    const created = []; // {oldId,newId}
    for (const [oldId, u] of map) {
      if (ONLY && !ONLY.includes(oldId)) continue;
      const base = u.name.replace(/-\d{2}$/, '');
      const newName = `${base}-${String(nextSeq).padStart(2, '0')}`;
      console.log(`\n== 组 ${oldId}（${u.name}，创意 ${u.creatives.length}，词 ${u.words.length}）→ ${newName}`);
      // 1) 克隆建组（暂停态）
      let newId;
      if (!DRY) {
        const payload = { ...u.raw, unit_name: newName, put_status: 2 };
        const r = await api('POST', '/api/manage/unit-create', { advertiserId: acc.adv, campaignId: String(u.raw.campaign_id), fields: payload });
        newId = String(r.unit_id ?? r.id ?? (r.data && r.data.unit_id));
        if (!newId || newId === 'undefined') throw new Error(`建组失败，返回：${JSON.stringify(r).slice(0, 300)}`);
        console.log(`  新组 ${newId} 创建成功`);
      }
      // 2) 词包：--pack 指定外部词表（word+匹配方式，过滤交易词）；否则=业务词+俱乐部词
      let pack, packLabel;
      if (PACK_FILE) {
        const raw = JSON.parse(require('fs').readFileSync(PACK_FILE, 'utf8'));
        pack = raw.filter((x) => !TRADE_RE.test(String(x.word))).map((x) => ({ word: String(x.word), matchType: MT_MAP[x.mt] ?? 3 }));
        packLabel = `外部词表 ${pack.length} 词`;
      } else {
        const bizWords = u.words.filter((w) => !TRADE_RE.test(String(w.word))).map((w) => String(w.word));
        pack = [...bizWords, ...CLUB_WORDS].map((word) => ({ word, matchType: 3 }));
        packLabel = `业务 ${bizWords.length} + 俱乐部 ${CLUB_WORDS.length} = ${pack.length}`;
      }
      console.log(`  词包：${packLabel}`);
      if (!DRY && newId) {
        const r = await api('POST', '/api/manage/word-create', { advertiserId: acc.adv, unitId: newId, campaignId: String(u.raw.campaign_id), words: pack });
        console.log(`  下发成功 ${r.successCount}/${r.total}${r.failed.length ? `，被拒: ${r.failed.slice(0, 6).map((f) => `${f.word}(${f.error})`).join('、')}` : ''}`);
        if (r.successCount < r.total - 5) throw new Error(`词下发失败过多，中止（组 ${newId}）`);
      }
      // 3) 重建创意（1:1 克隆素材）
      const items = u.creatives.map((c, i) => ({
        photoId: String(c.raw.photo_id),
        name: String(c.name || '').trim(),
        description: DESC[i % 2],
        actionBarText: '立即下载',
        clickTrackUrl: `https://api-cb.pzds.com/api/third/ad/click/kuaishou?channel_tag=kspzdj${acc.tag}&appCode=PZDJ&apkType=0&imei=__IMEI2__&oaid=__OAID2__&ip=__IP__&ipv4=__IPV4__&ipv6=__IPV6__&adCallback=__CALLBACK__&adId=__AID__&dId=__DID__&dName=__DNAME__&clickTime=__TS__&idfa=__IDFA2__&androidId=__ANDROIDID2__&ua=__UA__&deviceType=__OS__&advertiserId=__ACCOUNTID__&adName=__UNITNAME__&creativeId=__CID__&model=__MODEL__&csite=__CSITE__&llsid=__LLSID__`,
        fields: { creative_category: 80302, creative_tag: c.raw.creative_tag || undefined, recommendation: c.raw.recommendation || '找陪玩护航就来盼之电竞' },
      }));
      console.log(`  创意 ${items.length} 条待建`);
      if (!DRY && newId && items.length) {
        const r = await api('POST', '/api/manage/creative-create', { advertiserId: acc.adv, unitId: newId, items });
        const ok = r.filter((x) => x.ok).length;
        console.log(`  创意成功 ${ok}/${items.length}`);
        for (const x of r.filter((x) => !x.ok)) console.log(`    ❌ ${x.photoId} :: ${String(x.error).slice(0, 120)}`);
        if (ok < items.length) throw new Error(`创意有失败，中止（组 ${newId}），先排查再切`);
      }
      created.push({ oldId, newId });
      nextSeq += 1;
    }
    // 4) 切换
    if (CUTOVER && !DRY && created.length) {
      const all = created.filter((c) => c.newId);
      console.log(`\n切换：暂停旧组 ${created.map((c) => c.oldId).join(',')} / 开启新组 ${all.map((c) => c.newId).join(',')}`);
      for (const c of created) {
        await api('POST', '/api/manage/status', { advertiserId: acc.adv, level: 'unit', ids: [c.oldId], action: 'PAUSE' });
      }
      for (const c of all) {
        await api('POST', '/api/manage/status', { advertiserId: acc.adv, level: 'unit', ids: [c.newId], action: 'RUN' });
      }
      console.log('切换完成');
    }
  }
  console.log('\n全部完成');
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
