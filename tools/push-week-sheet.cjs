/* eslint-disable */
/**
 * 把 1123-1129 分析数据写入钉钉表格
 * 前置：node tools/week2-analyze.cjs（生成 .runtime/tmp/week/csv/*.csv）
 * 用法：node tools/push-week-sheet.cjs [--node NODE_ID] [--dry]
 *   --node 省略时会新建一个表格并把 nodeId 存到 .runtime/dingtalk-week.json
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CSV_DIR = path.join(ROOT, '.runtime', 'tmp', 'week', 'csv');
const STATE = path.join(ROOT, '.runtime', 'dingtalk-week.json');
const DWS =
  process.env.DWS_JS ||
  path.join(process.env.USERPROFILE || process.env.HOME || '', '.workbuddy/binaries/node/cli-connector-packages/node_modules/dingtalk-workspace-cli/bin/dws.js');
const NAME = '1123-1129信息流投放数据分析';
const DRY = process.argv.includes('--dry');
const argNode = (process.argv.find((a) => a.startsWith('--node=')) || '').split('=')[1];

function dwsOnce(args) {
  const res = spawnSync(process.execPath, [DWS, ...args, '--format', 'json'], {
    encoding: 'utf-8', timeout: 180000, maxBuffer: 32 * 1024 * 1024,
  });
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  let json = null;
  try {
    json = JSON.parse(out.slice(out.indexOf('{')));
  } catch {
    json = null;
  }
  return { ok: res.status === 0 && !(json && json.success === false), out, json };
}

/** 服务端偶发 THREADPOOL_BUSY / 限流，重试 4 次（间隔递增） */
function dws(args) {
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    last = dwsOnce(args);
    if (last.ok) return last.json || {};
    const busy = /THREADPOOL_BUSY|retryable|限流|busy/i.test(last.out);
    if (!busy) break;
    const wait = 1500 * (i + 1);
    console.log(`  · 服务繁忙，${wait}ms 后重试（${i + 1}/6）`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  }
  throw new Error(`${args.slice(0, 2).join(' ')} 失败：${last.out.replace(/\s+/g, ' ').slice(0, 300)}`);
}

/* 每张表：csv 文件、工作表名、表头列数、列格式表 [列字母, numberFormat] */
const SHEETS = [
  {
    file: '1-总数据.csv', name: '总数据', cols: 13, freezeRow: 1,
    fmts: [['B', '#,##0.00'], ['C', '#,##0'], ['D', '#,##0.00'], ['E', '#,##0'], ['F', '0.00%'], ['G', '0.00%'], ['H', '#,##0'], ['I', '#,##0.00'], ['J', '#,##0'], ['K', '#,##0.00'], ['L', '#,##0'], ['M', '#,##0.00']],
    widths: [['A', 90], ['B', 105], ['C', 105], ['D', 115], ['E', 95], ['F', 90], ['G', 135], ['H', 90], ['I', 110], ['J', 90], ['K', 130], ['L', 85], ['M', 110]],
  },
  {
    file: '2-分素材类型.csv', name: '分素材类型', cols: 9, freezeRow: 1,
    fmts: [['B', '#,##0.00'], ['C', '#,##0'], ['D', '#,##0.00'], ['E', '#,##0'], ['F', '0.00%'], ['G', '0.00%'], ['H', '#,##0'], ['I', '#,##0.00']],
    widths: [['A', 175], ['B', 105], ['C', 105], ['D', 115], ['E', 95], ['F', 90], ['G', 135], ['H', 90], ['I', 110]],
  },
  {
    file: '3-投放目标版位.csv', name: '投放目标-版位', cols: 14, freezeRow: 1,
    fmts: [['C', '#,##0.00'], ['D', '#,##0'], ['E', '#,##0.00'], ['F', '#,##0'], ['G', '0.00%'], ['H', '0.00%'], ['I', '#,##0'], ['J', '#,##0.00'], ['K', '#,##0'], ['L', '#,##0.00'], ['M', '#,##0'], ['N', '#,##0.00']],
    widths: [['A', 85], ['B', 85], ['C', 105], ['D', 105], ['E', 115], ['F', 95], ['G', 90], ['H', 135], ['I', 90], ['J', 110], ['K', 90], ['L', 130], ['M', 85], ['N', 110]],
  },
  {
    file: '4-人群包.csv', name: '人群包', cols: 10, freezeRow: 1,
    fmts: [['B', '#,##0'], ['C', '#,##0.00'], ['D', '#,##0'], ['E', '#,##0.00'], ['F', '#,##0'], ['G', '0.00%'], ['H', '0.00%'], ['I', '#,##0'], ['J', '#,##0.00']],
    widths: [['A', 340], ['B', 75], ['C', 105], ['D', 105], ['E', 115], ['F', 95], ['G', 90], ['H', 135], ['I', 90], ['J', 110]],
  },
  {
    file: '5-测试轮次.csv', name: '测试轮次', cols: 10, freezeRow: 1,
    fmts: [['C', '#,##0.00'], ['D', '#,##0'], ['E', '#,##0.00'], ['F', '#,##0'], ['G', '0.00%'], ['H', '0.00%'], ['I', '#,##0'], ['J', '#,##0.00']],
    widths: [['A', 80], ['B', 420], ['C', 105], ['D', 105], ['E', 115], ['F', 95], ['G', 90], ['H', 135], ['I', 90], ['J', 110]],
  },
];

const colLetter = (n) => String.fromCharCode(65 + n);

(async () => {
  let node = argNode;
  let docUrl = '';
  if (!node) {
    console.log('新建钉钉表格…');
    if (DRY) {
      console.log('[DRY] 跳过实际创建');
      return;
    }
    const created = dws(['sheet', 'create', '--name', NAME]);
    node = created.nodeId;
    docUrl = created.docUrl || '';
    console.log('已创建', node, docUrl);
  }
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ node, docUrl, name: NAME, createdAt: new Date().toISOString() }, null, 1), 'utf-8');

  // 现有工作表
  const list = dws(['sheet', 'list', '--node', node]);
  const existing = (list.sheets || []).map((s) => ({ ...s }));
  console.log('现有工作表：', existing.map((s) => s.name).join(' / '));
  const first = existing[0];
  const byName = new Map(existing.map((s) => [s.name, s.sheetId]));

  for (let i = 0; i < SHEETS.length; i += 1) {
    const def = SHEETS[i];
    let sheetId = byName.get(def.name);
    if (!sheetId) {
      if (i === 0 && first) {
        sheetId = first.sheetId;
      } else {
        const created = dws(['sheet', 'new', '--node', node, '--name', def.name]);
        sheetId = created.sheetId || created.sheet_id || (created.sheet && created.sheet.sheetId);
        if (!sheetId) {
          const l2 = dws(['sheet', 'list', '--node', node]);
          sheetId = (l2.sheets || []).find((s) => s.name === def.name)?.sheetId;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
      }
      byName.set(def.name, sheetId);
    }
    dws(['sheet', 'update', '--node', node, '--sheet-id', sheetId, '--name', def.name, '--frozen-row-count', String(def.freezeRow)]);
    console.log(`[${def.name}] sheetId=${sheetId}`);

    const csvPath = path.join(CSV_DIR, def.file);
    dws(['sheet', 'csv-put', '--node', node, '--sheet-id', sheetId, '--start-cell', 'A1', '--csv', `@${csvPath}`, '--allow-overwrite']);
    console.log(`  写入 ${def.file}`);

    // 表头样式
    const lastCol = colLetter(def.cols - 1);
    dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `A1:${lastCol}1`,
      '--bg-color', '#E8EEF7', '--font-weight', 'bold', '--h-align', 'center', '--v-align', 'middle', '--word-wrap', 'autoWrap', '--font-size', '11']);
    // 数据区对齐 + 换行
    const rowCount = fs.readFileSync(csvPath, 'utf-8').trim().split(/\r?\n/).length;
    dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `A2:${lastCol}${rowCount}`,
      '--h-align', 'right', '--v-align', 'middle']);
    // 合计行（最后一行）加粗底色，同时把首列左对齐
    dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `A${rowCount}:${lastCol}${rowCount}`,
      '--bg-color', '#FFF7E6', '--font-weight', 'bold']);
    dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `A1:A${rowCount}`, '--h-align', 'left']);
    if (def.name === '测试轮次') {
      dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `B2:B${rowCount}`, '--h-align', 'left', '--word-wrap', 'autoWrap']);
    }
    if (def.name === '人群包') {
      dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `A2:A${rowCount}`, '--h-align', 'left', '--word-wrap', 'autoWrap']);
    }
    // 数字格式（逐列）
    for (const [col, fmt] of def.fmts) {
      dws(['sheet', 'range', 'set-style', '--node', node, '--sheet-id', sheetId, '--range', `${col}2:${col}${rowCount}`, '--number-format', fmt]);
    }
    console.log('  样式完成');
  }

  // 列宽 + 行高
  for (let i = 0; i < SHEETS.length; i += 1) {
    const def = SHEETS[i];
    const l3 = dws(['sheet', 'list', '--node', node]);
    const sheetId = (l3.sheets || []).find((s) => s.name === def.name)?.sheetId;
    if (!sheetId) continue;
    for (const [c, w] of def.widths) {
      dws(['sheet', 'update-dimension', '--node', node, '--sheet-id', sheetId, '--dimension', 'COLUMNS', '--start-index', c, '--length', '1', '--pixel-size', String(w)]);
    }
    const rowCount = fs.readFileSync(path.join(CSV_DIR, def.file), 'utf-8').trim().split(/\r?\n/).length;
    dws(['sheet', 'update-dimension', '--node', node, '--sheet-id', sheetId, '--dimension', 'ROWS', '--start-index', '1', '--length', '1', '--pixel-size', '34']);
    if (rowCount > 1) {
      dws(['sheet', 'update-dimension', '--node', node, '--sheet-id', sheetId, '--dimension', 'ROWS', '--start-index', '2', '--length', String(rowCount - 1), '--pixel-size', '30']);
    }
  }
  console.log('全部完成', docUrl || '');
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
