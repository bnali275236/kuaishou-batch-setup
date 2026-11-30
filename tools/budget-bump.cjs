/**
 * 账户预算增量调整：读当前预算 → +N 元 → 回读确认
 * 用法：node tools/budget-bump.cjs --accounts 130483619,130483620 --add 100 [--dry]
 */
const BASE = 'http://127.0.0.1:7801';

const arg = (k, def) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : def;
};
const ACCOUNTS = String(
  arg('--accounts', '130483619,130483620,130483621,130483622'),
).split(',').map((s) => s.trim()).filter(Boolean);
const ADD = Number(arg('--add', 100));
const DRY = process.argv.includes('--dry');

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const j = await res.json();
  if (j.statusCode && j.statusCode >= 400) throw new Error(JSON.stringify(j.message).slice(0, 300));
  return j;
}

const getBudget = async (id) => {
  const j = await api('POST', '/api/manage/advertiser-budget/get', { advertiserId: id });
  return Number(j.day_budget) / 1000;
};

(async () => {
  const lines = [];
  for (const id of ACCOUNTS) {
    try {
      const before = await getBudget(id);
      const after = before + ADD;
      if (DRY) {
        lines.push(`${id}：${before} → ${after} 元 [DRY]`);
        continue;
      }
      await api('POST', '/api/manage/advertiser-budget', { advertiserId: id, budgetYuan: after });
      const check = await getBudget(id);
      lines.push(`${id}：${before} → ${check} 元 ${Math.abs(check - after) < 0.01 ? '✓' : '⚠️回读不符(期望' + after + ')'}`);
    } catch (e) {
      lines.push(`${id} ❌ ${e.message}`);
    }
  }
  console.log('账户预算调整（+' + ADD + ' 元）');
  for (const l of lines) console.log('  ' + l);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
