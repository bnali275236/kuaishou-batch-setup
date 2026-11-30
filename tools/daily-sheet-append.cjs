/* eslint-disable */
/**
 * 盼之电竞信息流投放日报表 —— 每日自动填行。
 *
 *   node tools/daily-sheet-append.cjs                 # 填昨日完整数据（daemon 09:35 触发）
 *   node tools/daily-sheet-append.cjs --date today    # 填当日（daemon 23:30 触发，次日会被覆盖成落定值）
 *   node tools/daily-sheet-append.cjs --date 2026-11-23
 *
 * 幂等：表格里已有该日期行 → 整行覆盖更新；没有 → 末尾追加。
 * 口径（与盯盘一致）：展示数=素材曝光（aclick），行为数=点击（bclick），行为率=行为数/展示数。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'monitor.config.json'), 'utf8'));
const DWS_JS = path.join(
  process.env.USERPROFILE || '',
  '.workbuddy',
  'binaries',
  'node',
  'cli-connector-packages',
  'node_modules',
  'dingtalk-workspace-cli',
  'bin',
  'dws.js',
);
const SHEET = CFG.dailySheet || {};
const log = (m) => console.log(`[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${m}`);

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dws(args) {
  const r = spawnSync(process.execPath, [DWS_JS, 'sheet', ...args, '--format', 'json'], {
    encoding: 'utf-8',
    timeout: 60000,
  });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  try {
    return JSON.parse(out);
  } catch {
    return { __raw: out.slice(0, 300) };
  }
}

const api = async (p, body) => {
  const res = await fetch(`${CFG.api}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    throw new Error(`HTTP ${res.status}: ${t.slice(0, 200)}`);
  }
};

const f2 = (v) => Math.round(Number(v || 0) * 100) / 100;

/**
 * 表内是「所有在投账户合计」，不是单户口径。
 * 2026-11-26 修正：此前按 SHEET.advertiserId 单户（618）取数，多户投放后填出来的行必然偏小。
 */
const ACCOUNTS = String(process.env.KS_ACCOUNTS || '130483618,130483619,130483620,130483621,130483622,130483623').split(',');

/** 组一行日报数据；无投放数据返回 null */
async function buildRow(dateStr) {
  let charge = 0;
  let show = 0;
  let bclick = 0;
  let activation = 0;
  let payCount = 0;
  let payCostSum = 0;
  for (const adv of ACCOUNTS) {
    const r = await api('/api/report/level/account', {
      advertiserId: adv,
      startDate: dateStr,
      endDate: dateStr,
      granularity: 'DAILY',
      page: 1,
      pageSize: 20,
    });
    const rows = r.rows || [];
    const row = rows.find((x) => Number(x.statHour) === 0) || rows.sort((a, b) => Number(b.charge || 0) - Number(a.charge || 0))[0];
    if (!row) continue;
    charge += Number(row.charge || 0);
    show += Number(row.aclick ?? row.show ?? 0);
    bclick += Number(row.bclick || 0);
    activation += Number(row.activation || 0);
    payCount += Number(row.payCount || 0);
    payCostSum += Number(row.payCost || 0) * Number(row.payCount || 0);
  }
  if (charge === 0 && show === 0) return null;

  return [
    dateStr,
    f2(charge),
    show,
    show > 0 ? f2((charge / show) * 1000) : 0,
    bclick,
    (show > 0 ? bclick / show * 100 : 0).toFixed(2) + '%',
    // 「注册」口径 = 激活：我们把注册当激活回传（ocpx180），所以这里取 activation 而非 registerCount
    activation,
    f2(activation ? charge / activation : 0),
    payCount,
    f2(payCount ? payCostSum / payCount : 0),
  ];
}

/** A 列找日期所在行（兼容 2026-11-23 / 2026/11/23 / 带时间后缀）；找不到返回 0 */
function findRow(dateStr) {
  const r = dws(['range', 'read', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', 'A2:A2000']);
  const cells = r.cells || [];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i] && cells[i][0];
    const v = c && c.value;
    if (v == null) continue;
    const s = String(v instanceof Date ? ymd(v) : v).replace(/\//g, '-');
    if (s.startsWith(dateStr)) return i + 2;
  }
  return 0;
}

function updateRow(rowNo, values) {
  const vals = values.map((v) => ({ type: 'text', text: String(v) }));
  return dws(['range', 'update', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', `A${rowNo}:J${rowNo}`, '--values', JSON.stringify([vals])]);
}

/**
 * 末尾追加一行。不用 sheet append 命令（它会把数字写成文本，SUM 求和全为 0），
 * 改为定位末尾空行后用 range update 写入：text 数字服务端自动识别为真数字。
 * 汇总行固定在第 2 行，数据行从第 3 行起。
 */
function appendRow(values) {
  const r = dws(['range', 'read', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', 'A1:A2000']);
  const cells = r.cells || [];
  let last = 1;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i] && cells[i][0];
    if (c && c.value != null && String(c.value).trim() !== '') last = i + 1;
  }
  const rowNo = Math.max(last + 1, 3);
  const vals = values.map((v) => ({ type: 'text', text: String(v) }));
  return dws(['range', 'update', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', `A${rowNo}:J${rowNo}`, '--values', JSON.stringify([vals])]);
}

/**
 * 按全部日期行重算第 2 行汇总（日期行 = A 列为 YYYY-MM-DD 的行，
 * 下方的版位小表不会混进来）。行更新后必须调一次，否则汇总会一直挂着旧值。
 */
function recomputeSummary() {
  const r = dws(['range', 'read', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', 'A1:J200']);
  const cells = r.cells || [];
  let charge = 0, show = 0, bclick = 0, act = 0, pay = 0, n = 0;
  for (const row of cells) {
    const a = row && row[0] && row[0].value;
    if (a == null) continue;
    if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(a).trim())) continue;
    const num = (s) => Number(String(s == null ? '' : s).replace(/,/g, '').replace('%', '')) || 0;
    charge += num(row[1] && row[1].value);
    show += num(row[2] && row[2].value);
    bclick += num(row[4] && row[4].value);
    act += num(row[6] && row[6].value);
    pay += num(row[8] && row[8].value);
    n++;
  }
  if (!n) return null;
  const vals = ['汇总', f2(charge), show, show ? f2((charge / show) * 1000) : 0, bclick,
    show ? (bclick / show * 100).toFixed(2) + '%' : '0.00%', act, act ? f2(charge / act) : 0, pay, pay ? f2(charge / pay) : 0];
  const u = dws(['range', 'update', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', 'A2:J2', '--values', JSON.stringify([vals.map((v) => ({ type: 'text', text: String(v) }))])]);
  return { ok: !u.__raw, vals };
}

(async () => {
  if (!SHEET.enabled || !SHEET.nodeId || !SHEET.sheetId) {
    log('dailySheet 未配置或未启用，跳过');
    return;
  }
  const argIdx = process.argv.indexOf('--date');
  let date = argIdx >= 0 ? process.argv[argIdx + 1] : ymd(new Date(Date.now() - 86400000));
  if (date === 'today') date = ymd(new Date());

  const row = await buildRow(date);
  if (!row) {
    log(`${date} 无投放数据，不填表`);
    return;
  }
  const existing = findRow(date);
  if (existing > 0) {
    const r = updateRow(existing, row);
    log(`${date} 已有第 ${existing} 行 → 覆盖更新 ${r.__raw ? 'FAIL ' + r.__raw : 'OK'}`);
  } else {
    const r = appendRow(row);
    log(`${date} 末尾追加一行 ${r.__raw ? 'FAIL ' + r.__raw : 'OK'}`);
  }
  const sum = recomputeSummary();
  if (sum) log(`汇总行重算 ${sum.ok ? 'OK' : 'FAIL'} → ${sum.vals.slice(1).join(' | ')}`);
})().catch((e) => {
  log(`填表失败：${e.message}`);
  process.exitCode = 1;
});
