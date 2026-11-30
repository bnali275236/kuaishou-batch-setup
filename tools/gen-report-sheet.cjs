/**
 * 生成「版位 × 转化目标」汇报表（Excel，样式对齐用户模板：标题红字、汇总浅橙、合计黄底、转化目标纵向合并）
 *
 * 用法：node tools/gen-report-sheet.cjs [--date 2026-11-26] [--out 路径.xlsx]
 * 数据来源：.tmp-t1.json（先跑 node tools/refresh-t1.cjs --date YYYY-MM-DD）
 *
 * 列口径（12 列，对齐用户 2026-11-25 模板）：
 *   消耗/千展/行为率/注册数/注册成本 ← 平台定稿
 *   充值次数/充值金额/下单次数/下单金额/下单成本 ← **平台报表不返回**，
 *   只有 payCount（付费次数）能对应「充值次数」，金额类留 0 由用户从后端补。
 */
const path = require('path');
const fs = require('fs');
const ExcelJS = require(path.join(__dirname, '..', '.tmp-xlsx', 'node_modules', 'exceljs'));

const arg = (k, def) => {
  const i = process.argv.indexOf(k);
  if (i >= 0) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(k + '='));
  return eq ? eq.slice(k.length + 1) : def;
};
const DATE = arg('--date', '2026-11-25');
const ROOT = path.join(__dirname, '..');
const OUT = arg('--out', path.join('D:', '/.A/盼之电竞AI/文档', `${DATE.replace(/-/g, '')}快手分版位投放数据.xlsx`));

// 账户 → 版位/目标 归属
const MAP = {
  '130483619': { target: '激活', scene: '信息流' },
  '130483620': { target: '付费', scene: '信息流' },
  '130483621': { target: '激活', scene: '搜索' },
  '130483622': { target: '付费', scene: '搜索' },
};

const raw = JSON.parse(fs.readFileSync(path.join(ROOT, '.tmp-t1.json'), 'utf8'));
const pick = (target, scene) => {
  const rows = raw.filter((o) => MAP[o.advertiserId] && MAP[o.advertiserId].target === target && MAP[o.advertiserId].scene === scene);
  return rows.reduce((a, o) => ({
    charge: a.charge + Number(o.charge || 0),
    show: a.show + Number(o.aclick || 0),
    click: a.click + Number(o.bclick || 0),
    conv: a.conv + Number(o.activation || 0),
    pay: a.pay + Number(o.payCount || 0),
  }), { charge: 0, show: 0, click: 0, conv: 0, pay: 0 });
};
const merge = (list) => list.reduce((a, o) => ({
  charge: a.charge + o.charge, show: a.show + o.show, click: a.click + o.click, conv: a.conv + o.conv, pay: a.pay + o.pay,
}), { charge: 0, show: 0, click: 0, conv: 0, pay: 0 });

const A = { info: pick('激活', '信息流'), search: pick('激活', '搜索') };
const P = { info: pick('付费', '信息流'), search: pick('付费', '搜索') };
const rows = [
  { target: '激活', scene: '信息流', d: A.info },
  { target: '激活', scene: '搜索', d: A.search },
  { target: '激活', scene: '汇总', d: merge([A.info, A.search]), sum: true },
  { target: '付费', scene: '信息流', d: P.info },
  { target: '付费', scene: '搜索', d: P.search },
  { target: '付费', scene: '汇总', d: merge([P.info, P.search]), sum: true },
  { target: '全天合计', scene: '', d: merge([A.info, A.search, P.info, P.search]), total: true },
];

const f2 = (n) => Math.round(n * 100) / 100;
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('分版位数据', { views: [{ showGridLines: false }] });

ws.columns = [
  { width: 11 }, { width: 9 }, { width: 11 }, { width: 10 }, { width: 9 },
  { width: 9 }, { width: 10 }, { width: 10 }, { width: 11 }, { width: 10 }, { width: 11 }, { width: 10 },
];

const THIN = { style: 'thin', color: { argb: 'FFBFBFBF' } };
const border = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const FILL_SUM = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFBE2D5' } };
const FILL_TOTAL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
const FILL_HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
const LAST_COL = 12;

// 标题
ws.mergeCells(1, 1, 1, LAST_COL);
const t = ws.getCell('A1');
t.value = `${Number(DATE.slice(5, 7))}月${Number(DATE.slice(8, 10))}日快手分版位投放数据`;
t.font = { name: '微软雅黑', size: 14, bold: true, color: { argb: 'FFC00000' } };
t.alignment = { horizontal: 'center', vertical: 'middle' };
t.border = border;
ws.getRow(1).height = 30;

// 表头
const HEAD = [
  '转化目标', '版位', '消耗（元）', '千展（元）', '行为率', '注册数', '注册成本',
  '充值次数', '充值金额', '下单次数', '下单金额', '下单成本',
];
const hr = ws.getRow(2);
HEAD.forEach((h, i) => {
  const c = hr.getCell(i + 1);
  c.value = h;
  c.font = { name: '微软雅黑', size: 10, bold: true };
  c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  c.border = border;
  c.fill = FILL_HEAD;
});
hr.height = 26;

// 数据行
//   充值次数默认取平台 payCount；充值/下单金额平台不返回，留 0（用户从后端补）
rows.forEach((r, idx) => {
  const rowNo = idx + 3;
  const row = ws.getRow(rowNo);
  const d = r.d;
  const rechargeCnt = d.pay;
  const vals = [
    r.target,
    r.scene,
    f2(d.charge),
    d.show ? f2((d.charge / d.show) * 1000) : 0,
    d.show ? d.click / d.show : 0,
    d.conv,
    d.conv ? f2(d.charge / d.conv) : 0,
    rechargeCnt,
    0, // 充值金额（平台不返回）
    0, // 下单次数
    0, // 下单金额
    0, // 下单成本
  ];
  vals.forEach((v, i) => {
    const c = row.getCell(i + 1);
    c.value = v;
    c.border = border;
    c.font = { name: '微软雅黑', size: 10, bold: !!(r.sum || r.total) };
    if (i === 4) { c.numFmt = '0.00%'; c.alignment = { horizontal: 'center' }; }
    else if (i === 0 || i === 1) c.alignment = { horizontal: 'center', vertical: 'middle' };
    else if (i === 5 || i === 7 || i === 9) { c.numFmt = '0'; c.alignment = { horizontal: 'center' }; }
    else if (i === 8 || i === 10 || i === 11) { c.numFmt = '#,##0.##'; c.alignment = { horizontal: 'right' }; }
    else { c.numFmt = '#,##0.00'; c.alignment = { horizontal: 'right' }; }
    if (r.sum) c.fill = FILL_SUM;
    if (r.total) c.fill = FILL_TOTAL;
  });
  row.height = 22;
});

// 合并：转化目标 + 全天合计的「版位」列
ws.mergeCells('A3:A5');
ws.mergeCells('A6:A8');
ws.mergeCells('A9:B9');

// 汇总行 + 合计行补边框（含合并前单元）
[5, 8, 9].forEach((n) => {
  for (let i = 1; i <= LAST_COL; i += 1) ws.getRow(n).getCell(i).border = border;
});

const out = path.resolve(OUT);
fs.mkdirSync(path.dirname(out), { recursive: true });
wb.xlsx.writeFile(out).then(() => {
  console.log('已生成', out);
  console.log('口径：千展=消耗/展示×1000，行为率=点击/展示，注册成本=消耗/注册数；充值/下单金额列平台不返回，留 0');
  rows.forEach((r) => {
    const d = r.d;
    console.log(
      ` ${r.target}${r.scene ? '·' + r.scene : ''}`.padEnd(14),
      '消耗', f2(d.charge),
      '| 展示', d.show,
      '| 千展', d.show ? f2((d.charge / d.show) * 1000) : 0,
      '| 行为率', d.show ? ((d.click / d.show) * 100).toFixed(2) + '%' : '-',
      '| 注册', d.conv,
      '| 成本', d.conv ? f2(d.charge / d.conv) : '-',
    );
  });
}).catch((e) => { console.error('FAIL', e.message); process.exit(1); });
