/* eslint-disable */
/**
 * 校准钉钉日报表：用「平台定稿」重写指定日期行，并按日期行重算第 2 行汇总。
 *
 *   node tools/sync-daily-sheet.cjs --date 2026-11-24
 *   node tools/sync-daily-sheet.cjs --all          # 表内所有日期行全部按平台定稿重写
 *   node tools/sync-daily-sheet.cjs --all --dry    # 只比对不写
 *
 * 为什么要它：daily-sheet-append.cjs 用本地库/单户口径填表，本地库日行可能是当天中途同步的
 * 快照（例如 620 某日下午同步后再没刷新），填出来的消耗/注册会偏小。本脚本一律回平台取定稿。
 * 口径：展示数=素材曝光(aclick)，行为数=按钮点击(bclick)，行为率=行为数/展示数，
 *      千展=消耗/展示×1000，注册=激活(ocpx180)，注册成本=消耗/注册。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'monitor.config.json'), 'utf8'));
const SHEET = CFG.dailySheet || {};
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
const API = CFG.api || 'http://127.0.0.1:7801';
const ACCOUNTS = String(process.env.KS_ACCOUNTS || '130483618,130483619,130483620,130483621,130483622,130483623').split(',');

const arg = (k, def) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : def; };
const DRY = process.argv.includes('--dry');
const ALL = process.argv.includes('--all');
const DATE = arg('--date', '');
const f2 = (v) => Math.round(Number(v || 0) * 100) / 100;

function dws(args) {
  const r = spawnSync(process.execPath, [DWS_JS, 'sheet', ...args, '--format', 'json'], {
    encoding: 'utf-8', timeout: 90000, maxBuffer: 1e8,
  });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  try { return JSON.parse(out); } catch { return { __raw: out.slice(0, 300) }; }
}

async function api(p, body) {
  const res = await fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const t = await res.text();
  try { return JSON.parse(t); } catch { throw new Error('HTTP ' + res.status + ' ' + t.slice(0, 200)); }
}

/** 平台定稿：逐户查，聚合 */
async function platformRow(dateStr) {
  let charge = 0, show = 0, bclick = 0, act = 0, pay = 0;
  const detail = [];
  for (const adv of ACCOUNTS) {
    const page = await api('/api/report/level/account', {
      advertiserId: adv, startDate: dateStr, endDate: dateStr, granularity: 'DAILY', page: 1, pageSize: 50,
    });
    const rows = page.rows || [];
    const r = rows[0] || {};
    const c = Number(r.charge || 0), s = Number(r.aclick || 0), b = Number(r.bclick || 0);
    const a = Number(r.activation || 0), p = Number(r.payCount || 0);
    charge += c; show += s; bclick += b; act += a; pay += p;
    if (c || s) detail.push(`${adv.slice(-3)} ${f2(c)}/${s}/${a}`);
  }
  return {
    charge, show, bclick, act, pay, detail,
    kds: show ? (charge / show) * 1000 : 0,
    ratio: show ? bclick / show : 0,
    cost: act ? charge / act : 0,
    payCost: pay ? charge / pay : 0,
  };
}

function toRowVals(dateStr, p) {
  return [
    dateStr,
    f2(p.charge),
    p.show,
    f2(p.kds),
    p.bclick,
    (p.ratio * 100).toFixed(2) + '%',
    p.act,
    f2(p.cost),
    p.pay,
    f2(p.payCost),
  ];
}

const textVals = (vals) => [vals.map((v) => ({ type: 'text', text: String(v) }))];

function readSheet(range) {
  const r = dws(['range', 'read', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', range]);
  return r.cells || [];
}

function normDate(v) {
  if (v == null) return '';
  return String(v).replace(/\//g, '-').trim().slice(0, 10);
}

(async () => {
  const rows = readSheet('A1:J200');
  const dataRows = [];
  rows.forEach((row, i) => {
    const a = row && row[0] && row[0].value;
    const d = normDate(a);
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(d)) dataRows.push({ rowNo: i + 1, date: d, row });
  });
  console.log('表内日期行：', dataRows.map((r) => `${r.date}@${r.rowNo}`).join(', '));

  const targets = ALL ? dataRows.map((r) => r) : dataRows.filter((r) => r.date === DATE);
  if (!targets.length) { console.log('没有匹配的日期行', DATE); return; }

  const compiled = [];
  for (const t of targets) {
    const p = await platformRow(t.date);
    const vals = toRowVals(t.date, p);
    const old = t.row.map((c) => (c && c.value != null ? String(c.value) : ''));
    compiled.push({ rowNo: t.rowNo, date: t.date, vals, old, p });
    console.log(`\n${t.date} 第${t.rowNo}行`);
    console.log('  表内：', old.slice(1).join(' | '));
    console.log('  定稿：', vals.slice(1).join(' | '));
    console.log('  分户：', p.detail.join('  '));
  }

  if (DRY) { console.log('\n[dry] 未写入'); return; }

  for (const c of compiled) {
    const r = dws(['range', 'update', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', `A${c.rowNo}:J${c.rowNo}`, '--values', JSON.stringify(textVals(c.vals))]);
    console.log(`${c.date} 行${c.rowNo} 写入 ${r.__raw ? 'FAIL ' + r.__raw : 'OK'}`);
  }

  // 汇总行：按所有日期行重算（第 2 行）
  let charge = 0, show = 0, bclick = 0, act = 0, pay = 0;
  for (const d of dataRows) {
    const v = d.row.map((c) => (c && c.value != null ? String(c.value) : ''));
    // 优先用刚写入的值
    const fixed = compiled.find((x) => x.rowNo === d.rowNo);
    const src = fixed ? fixed.vals : v;
    const num = (s) => Number(String(s).replace(/,/g, '').replace('%', '')) || 0;
    charge += num(src[1]); show += num(src[2]); bclick += num(src[4]); act += num(src[6]); pay += num(src[8]);
  }
  const sumVals = ['汇总', f2(charge), show, show ? f2((charge / show) * 1000) : 0, bclick,
    show ? (bclick / show * 100).toFixed(2) + '%' : '0.00%', act, act ? f2(charge / act) : 0, pay, pay ? f2(charge / pay) : 0];
  const r = dws(['range', 'update', '--node', SHEET.nodeId, '--sheet-id', SHEET.sheetId, '--range', 'A2:J2', '--values', JSON.stringify(textVals(sumVals))]);
  console.log(`\n汇总行 写入 ${r.__raw ? 'FAIL ' + r.__raw : 'OK'} →`, sumVals.slice(1).join(' | '));
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
