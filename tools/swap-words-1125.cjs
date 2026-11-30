/**
 * 词包换血 2026-11-25：暂停账号交易类词（平台无删除接口，暂停=不参竞价），
 * 换成电竞俱乐部词（三角洲烽火联赛 18 队 + 无畏契约 VCT CN 12 队 + 野人电竞，每队 2-3 词）。
 * 范围：621/622 各 6 个 1125 搜索组。用法：node tools/swap-words-1125.cjs [--dry]
 */
const BASE = 'http://127.0.0.1:7801';
const DRY = process.argv.includes('--dry');

const ACCOUNT_UNITS = [
  { adv: '130483621', units: ['45717393223', '45717391151', '45717389473', '45717387218', '45717385621', '45717383981'] },
  { adv: '130483622', units: ['45717452022', '45717450147', '45717448009', '45717446336', '45717444594', '45717442631'] },
];

/** 账号交易关联词正则：平台名 + 买卖/回收/估值/代售 等；保留 代练/陪玩/上分 等自有业务词 */
const TRADE_RE = /(交易|买卖|出售|回收|购买|寄售|估值|估价|租号|买号|卖号|5173|DD373|交易猫|闲鱼|转转|转卖|代售)/;

/** 俱乐部新词：每队 2-3 个，广泛匹配（matchType 3） */
const CLUB_WORDS = [
  // 无畏契约 VCT CN 12 队
  '无畏契约EDG', '无畏契约EDG战队',
  '无畏契约BLG', '无畏契约BLG战队',
  '无畏契约AG', '无畏契约AG战队',
  '无畏契约FPX', '无畏契约FPX战队',
  '无畏契约JDG', '无畏契约JDG战队',
  '无畏契约TE', '无畏契约TE战队',
  '无畏契约TEC', '无畏契约TEC战队',
  '无畏契约TYLOO', '无畏契约天禄',
  '无畏契约狼队', '狼队无畏契约',
  '无畏契约XLG', '无畏契约XLG战队',
  '无畏契约NOVA', '无畏契约NOVA战队',
  '无畏契约DRG', '无畏契约DRG战队',
  // 三角洲烽火职业联赛（与上面去重后补专属队）
  '三角洲白鲨', '三角洲白鲨战队',
  '三角洲eStar', 'eStar战队',
  '三角洲JAG', '三角洲JAG战队',
  '三角洲JXG', '三角洲JXG战队',
  '三角洲KSG', '三角洲KSG战队',
  '三角洲狼队',
  '三角洲LGD', '杭州LGD',
  '三角洲OA', '三角洲OA战队',
  '三角洲Q9', '情久战队',
  '三角洲RSG', '三角洲RSG战队',
  '三角洲SYG', '三角洲SYG战队',
  '三角洲WBG', '三角洲WBG战队',
  // 用户点名
  '野人电竞', '野人电竞俱乐部',
];

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(JSON.stringify(j.message).slice(0, 300));
  return j;
}

(async () => {
  console.log(`俱乐部新词 ${CLUB_WORDS.length} 个${DRY ? ' [DRY]' : ''}`);
  for (const { adv, units } of ACCOUNT_UNITS) {
    for (const unitId of units) {
      const words = await api('POST', '/api/manage/word-list', { advertiserId: adv, unitId });
      const trade = words.filter((w) => TRADE_RE.test(String(w.word)));
      console.log(`\n== ${adv.slice(-3)} 组 ${unitId}：词包 ${words.length}，交易词 ${trade.length}`);
      if (DRY) {
        console.log('  [DRY] 待暂停:', trade.slice(0, 5).map((w) => w.word).join('、'), '...');
        continue;
      }
      // 1) 暂停交易词（内部按 20 个一批）
      const ids = trade.map((w) => String(w.word_info_id));
      if (ids.length) {
        const r = await api('POST', '/api/manage/word-status', { advertiserId: adv, wordInfoIds: ids, putStatus: 2 });
        console.log(`  暂停交易词 ${r.successCount}/${r.total}${r.failed.length ? ` 失败 ${r.failed.length}` : ''}`);
      }
      // 2) 新增俱乐部词
      const c = await api('POST', '/api/manage/word-create', {
        advertiserId: adv,
        unitId,
        words: CLUB_WORDS.map((word) => ({ word, matchType: 3 })),
      });
      console.log(`  新增俱乐部词 ${c.successCount}/${c.total}${c.failed.length ? `，被拒: ${c.failed.slice(0, 8).map((f) => `${f.word}(${f.error})`).join('、')}` : ''}`);
    }
  }
  console.log('\n完成');
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
