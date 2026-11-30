/* eslint-disable */
/**
 * 生成「上周投放汇报」：Excel 表格 + HTML 曲线图（单文件，内联 echarts，离线可用）
 * 输入：.runtime/tmp/week/summary.json（先跑 node tools/week-analyze.cjs）
 * 用法：node tools/gen-week-report.cjs [--out-xlsx 路径] [--out-html 路径]
 */
const path = require('path');
const fs = require('fs');
const ExcelJS = require(path.join(__dirname, '..', '.tmp-xlsx', 'node_modules', 'exceljs'));

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, '.runtime', 'tmp', 'week');
const S = JSON.parse(fs.readFileSync(path.join(DIR, 'summary.json'), 'utf-8'));
const arg = (k, d) => {
  const eq = process.argv.find((a) => a.startsWith(k + '='));
  const i = process.argv.indexOf(k);
  return eq ? eq.slice(k.length + 1) : i >= 0 ? process.argv[i + 1] : d;
};

const OUT_DIR = 'D:/.A/盼之电竞AI/文档';
const XLSX = path.resolve(arg('--out-xlsx', path.join(OUT_DIR, '上周投放汇报_11.23-11.29.xlsx')));
const HTML = path.resolve(arg('--out-html', path.join(OUT_DIR, '上周投放汇报_11.23-11.29.html')));

const f2 = (n, d = 2) => (n == null || !Number.isFinite(Number(n)) ? '' : Number(n).toFixed(d));
const intf = (n) => (n == null ? '' : Number(n).toLocaleString('en-US'));
const pct = (n) => (n == null ? '' : `${f2(n)}%`);
const md = (s) => (s ? s.slice(5) : '');

/* ============================ Excel ============================ */
const wb = new ExcelJS.Workbook();
wb.creator = '盼之电竞投放工作台';

const RED = 'FFC0392B';
const HEAD_BG = 'FFF5F7FA';
const BAND = 'FFFAFAFA';
const YELLOW = 'FFFFF3C4';
const ORANGE = 'FFFDE8D6';
const border = { top: { style: 'thin', color: { argb: 'FFE0E0E0' } }, left: { style: 'thin', color: { argb: 'FFE0E0E0' } }, bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } }, right: { style: 'thin', color: { argb: 'FFE0E0E0' } } };

function styleHeader(row, cols) {
  row.height = 22;
  for (let i = 1; i <= cols; i += 1) {
    const c = row.getCell(i);
    c.font = { bold: true, size: 10, color: { argb: 'FF333333' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_BG } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = border;
  }
}

function titleRow(ws, text, cols, sub) {
  ws.mergeCells(1, 1, 1, cols);
  const t = ws.getCell(1, 1);
  t.value = text;
  t.font = { bold: true, size: 15, color: { argb: RED } };
  t.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 30;
  if (sub) {
    ws.mergeCells(2, 1, 2, cols);
    const s = ws.getCell(2, 1);
    s.value = sub;
    s.font = { size: 9, color: { argb: 'FF888888' } };
    s.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(2).height = 16;
  }
}

function bodyStyle(ws, fromRow, toRow, cols, numCols = [], pctCols = []) {
  for (let r = fromRow; r <= toRow; r += 1) {
    ws.getRow(r).height = 19;
    for (let i = 1; i <= cols; i += 1) {
      const c = ws.getRow(r).getCell(i);
      c.border = border;
      c.font = { size: 10, color: { argb: 'FF333333' } };
      c.alignment = { vertical: 'middle', horizontal: i === 1 ? 'left' : 'center' };
      if (numCols.includes(i)) c.numFmt = '#,##0.00';
      if (pctCols.includes(i)) c.numFmt = '0.00"%"';
    }
  }
}

/* ---------- Sheet 1 上周总览 ---------- */
{
  const ws = wb.addWorksheet('上周总览', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = [{ width: 22 }, { width: 16 }, { width: 16 }, { width: 40 }, { width: 14 }, { width: 14 }];
  titleRow(ws, `快手投放周报 · ${S.range.start} ~ ${S.range.end}`, 6, '口径：消耗=charge，展示=素材曝光（aclick），点击=bclick，点击率=点击/展示，激活成本=消耗/激活；数据取自平台定稿并落本地库');

  const head = ['核心指标', '数值', '日均', '说明'];
  ws.addRow(head);
  styleHeader(ws.getRow(3), 4);

  const t = S.totals;
  const rows = [
    ['消耗（元）', t.charge, f2(t.charge / 7), '全周实际消耗，周内最高 11-25（2,229.78）'],
    ['展示（次）', t.aclick, intf(Math.round(t.aclick / 7)), '素材曝光量，非封面曝光'],
    ['点击（次）', t.bclick, intf(Math.round(t.bclick / 7)), ''],
    ['点击率', t.ctr, '', '点击 / 展示'],
    ['千展成本（元）', t.cpm, '', '消耗 / 展示 × 1000'],
    ['激活（个）', t.act, f2(t.act / 7, 1), '转化目标 = 激活'],
    ['激活成本（元）', t.cpa, '', '消耗 / 激活'],
    ['付费（单）', t.pay, '0', '⚠️ 全周 0 单，付费回传疑似未打通'],
    ['注册（个）', t.reg, '0', '注册事件未回传'],
    ['在投计划（个）', S.plans.length, '', `六个账户累计 ${S.plans.length} 个计划参与测试`],
  ];
  rows.forEach((r, i) => {
    const row = ws.addRow(r);
    row.getCell(1).font = { bold: true, size: 10, color: { argb: 'FF333333' } };
    if (i % 2 === 1) for (let c = 1; c <= 4; c += 1) row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
  });
  bodyStyle(ws, 4, 3 + rows.length, 4, [2, 3], []);
  ws.getColumn(4).alignment = { wrapText: true, vertical: 'middle' };

  const startRow = 5 + rows.length;
  ws.mergeCells(startRow, 1, startRow, 6);
  const h = ws.getCell(startRow, 1);
  h.value = '关键结论（先看这里）';
  h.font = { bold: true, size: 11, color: { argb: RED } };
  ws.getRow(startRow).height = 24;

  const conclusions = [
    `1. 规模：全周消耗 ${f2(t.charge)} 元、激活 ${t.act} 个、激活成本 ${f2(t.cpa)} 元。11-25 达到峰值 2,229.78 后逐日回落至 11-28 的 681.14，属于「每天重搭 + 夜间定时关停」的节奏造成的投放时长不足，不是计划跑不动。`,
    `2. 付费链路：六个账户全周付费 0 单、注册 0。付费目标户（信息流付费 / 搜索付费）只能用「激活成本」近似评估，付费成本与充值金额链路必须优先排查（建议核对回传事件与付费目标设置）。`,
    `3. 版位效率：信息流激活消耗 3,720.30（占 45%）、CPA 31.80；信息流付费 1,444.52、CPA 16.41；搜索两个户合计仅 1,129.09（占 13.7%），量级始终没打开，搜索线暂不具备放量条件。`,
    `4. 出价：激活目标 5 元档 CPA 43.66，反而高于 15 元档 24.41 —— 低出价没有换来低成本，只降低了拿量能力；付费户 220 档 CPA 14.69 优于 200 档 26.52。`,
    `5. 素材：低成本 10.71 / 新素材MCB 15.80 / 全素材 24.64 / 爆款Top3 52.52 / 活动陪玩 88.17 / 历史爆款 126.96（单位元/激活）。素材策略比出价对成本的影响更大。`,
  ];
  conclusions.forEach((txt, i) => {
    const r = startRow + 1 + i;
    ws.mergeCells(r, 1, r, 6);
    const c = ws.getCell(r, 1);
    c.value = txt;
    c.font = { size: 10, color: { argb: 'FF333333' } };
    c.alignment = { wrapText: true, vertical: 'top' };
    c.border = border;
    ws.getRow(r).height = 40;
  });
}

/* ---------- Sheet 2 分日趋势 ---------- */
{
  const ws = wb.addWorksheet('分日趋势', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [{ width: 14 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 11 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }];
  titleRow(ws, '分日趋势', 9, '11-23 计划级报表已超出平台 7 天窗口，该日仅账户级可得（已并入明细的计划行并标注）');
  ws.addRow(['日期', '消耗（元）', '展示', '点击', '点击率', '激活', '激活成本', '千展成本', '付费']);
  styleHeader(ws.getRow(3), 9);
  S.daily.forEach((d) => {
    ws.addRow([d.statDate.slice(5), d.charge, d.aclick, d.bclick, d.ctr, d.act, d.cpa, d.cpm, d.pay]);
  });
  const totalRow = ws.addRow(['合计', S.totals.charge, S.totals.aclick, S.totals.bclick, S.totals.ctr, S.totals.act, S.totals.cpa, S.totals.cpm, S.totals.pay]);
  bodyStyle(ws, 4, totalRow.number, 9, [2, 8], [5]);
  for (let i = 1; i <= 9; i += 1) {
    const c = totalRow.getCell(i);
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
  }
}

/* ---------- Sheet 3 版位×目标 ---------- */
{
  const ws = wb.addWorksheet('版位×目标', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [{ width: 24 }, { width: 11 }, { width: 14 }, { width: 11 }, { width: 14 }, { width: 12 }, { width: 11 }, { width: 11 }, { width: 12 }];
  titleRow(ws, '版位 × 转化目标', 9, '按账户定位归桶：信息流（站内信息流 [6]）/ 搜索 / 最大转化（MCB）/ 周期稳投');
  ws.addRow(['版位 · 目标', '计划数', '消耗（元）', '消耗占比', '展示', '点击', '点击率', '激活', '激活成本']);
  styleHeader(ws.getRow(3), 9);
  const totalCharge = S.totals.charge;
  S.byBucket.forEach((b) => {
    ws.addRow([b.key, b.plans, b.charge, Number(((b.charge / totalCharge) * 100).toFixed(1)), b.aclick, b.bclick, b.ctr, b.act, b.cpa]);
  });
  const totalRow = ws.addRow(['合计', S.plans.length, S.totals.charge, 100, S.totals.aclick, S.totals.bclick, S.totals.ctr, S.totals.act, S.totals.cpa]);
  bodyStyle(ws, 4, totalRow.number, 9, [3], [4, 7]);
  for (let i = 1; i <= 9; i += 1) {
    const c = totalRow.getCell(i);
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
  }
  // CPA 高亮：>50 红字
  for (let r = 4; r < totalRow.number; r += 1) {
    const v = ws.getRow(r).getCell(9).value;
    if (typeof v === 'number' && v > 50) ws.getRow(r).getCell(9).font = { size: 10, bold: true, color: { argb: 'FFC0392B' } };
  }
}

/* ---------- Sheet 4 测试轮次 ---------- */
{
  const ws = wb.addWorksheet('测试轮次', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [{ width: 12 }, { width: 11 }, { width: 14 }, { width: 12 }, { width: 11 }, { width: 12 }, { width: 60 }];
  titleRow(ws, '按测试轮次对比', 7, '轮次 = 计划名日期后缀；带 B 的为同期对照组');
  ws.addRow(['轮次', '计划数', '消耗（元）', '消耗占比', '激活', '激活成本', '本批主要测试变量']);

  const roundNote = {
    '11-23': '618 最大转化（MCB）首跑，新素材',
    '11-24': '六户首轮全量：全素材 / 低成本素材 × 信息流·搜索 × 激活·付费',
    '11-25': '全素材加量 + 人群包定向试水',
    '11-26': '四户重搭（人群包 + 搜索词），19:50–23:58 短时段',
    '11-26B': '无人群包对照组 + 年龄 18–35（搜索户不支持年龄定向，为空壳）',
    '11-27': '五计划矩阵：阶梯出价 4–8 / 双人群包 / 活动陪玩素材 / 搜索高低出价',
    '11-28': '全素材铺量：信息流激活 5 元 + 年龄 50 内；信息流付费 200 + 三角洲人群包',
  };
  styleHeader(ws.getRow(3), 7);
  S.byRound.forEach((b) => {
    ws.addRow([b.key, b.plans, b.charge, Number(((b.charge / S.totals.charge) * 100).toFixed(1)), b.act, b.cpa, roundNote[b.key] || '']);
  });
  const totalRow = ws.addRow(['合计', S.plans.length, S.totals.charge, 100, S.totals.act, S.totals.cpa, '']);
  bodyStyle(ws, 4, totalRow.number, 7, [3], [4]);
  ws.getColumn(7).alignment = { wrapText: true, vertical: 'middle' };
  for (let r = 4; r <= totalRow.number; r += 1) ws.getRow(r).height = 26;
  for (let i = 1; i <= 7; i += 1) {
    const c = totalRow.getCell(i);
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
  }
}

/* ---------- Sheet 5 素材策略 ---------- */
{
  const ws = wb.addWorksheet('素材策略', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [{ width: 16 }, { width: 11 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 11 }, { width: 12 }, { width: 12 }];
  titleRow(ws, '素材策略对比', 8, '素材策略取自计划名（新建时的策略标记），同一策略跨账户合并');
  ws.addRow(['素材策略', '计划数', '消耗（元）', '消耗占比', '展示', '点击', '点击率', '激活成本']);
  styleHeader(ws.getRow(3), 8);
  S.byStrategy.forEach((b) => {
    ws.addRow([b.key, b.plans, b.charge, Number(((b.charge / S.totals.charge) * 100).toFixed(1)), b.aclick, b.bclick, b.ctr, b.cpa]);
  });
  bodyStyle(ws, 4, 3 + S.byStrategy.length, 8, [3], [4, 7]);
  for (let r = 4; r <= 3 + S.byStrategy.length; r += 1) {
    const v = ws.getRow(r).getCell(8).value;
    if (typeof v === 'number') {
      const good = v <= 20;
      ws.getRow(r).getCell(8).font = { size: 10, bold: true, color: { argb: good ? 'FF0E9F6E' : v > 60 ? 'FFC0392B' : 'FF333333' } };
    }
  }
}

/* ---------- Sheet 6 出价档对比 ---------- */
{
  const ws = wb.addWorksheet('出价档对比', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [{ width: 14 }, { width: 14 }, { width: 11 }, { width: 14 }, { width: 12 }, { width: 11 }, { width: 12 }, { width: 34 }];
  titleRow(ws, '出价档对比', 8, '出价为组级 cpa_bid 当前回读值；激活目标与付费目标的出价不可直接互比，已分组呈现');
  ws.addRow(['转化目标', '出价档（元）', '计划数', '消耗（元）', '消耗占比', '激活', '激活成本', '备注']);
  styleHeader(ws.getRow(3), 8);
  const bidNote = {
    '激活｜5': '低出价档：拿量慢，成本反而更高',
    '激活｜15': '主力档，本周性价比最优的大盘档位',
    '激活｜16.5': '提价 10% 后的档位，样本极小',
    '激活｜4~8': '阶梯出价（4/5/6/7/8 分档）',
    '激活｜最大转化': 'MCB 无出价，成本最优',
    '付费｜200': '主力付费档',
    '付费｜220': '付费提价档，成本明显更优',
    '付费｜250': '搜索付费高报价，几乎没起量',
    '付费｜100': '早期低价档，已停',
    '付费｜最大转化': 'MCB 付费',
  };
  S.byBid.forEach((b) => {
    ws.addRow([b.key.split('｜')[0], b.key.split('｜')[1], b.plans, b.charge, Number(((b.charge / S.totals.charge) * 100).toFixed(1)), b.act, b.cpa, bidNote[b.key] || '']);
  });
  bodyStyle(ws, 4, 3 + S.byBid.length, 8, [4], [5]);
  ws.getColumn(8).alignment = { wrapText: true, vertical: 'middle' };
}

/* ---------- Sheet 7 计划明细 ---------- */
{
  const ws = wb.addWorksheet('计划明细', { views: [{ state: 'frozen', ySplit: 3, xSplit: 2 }] });
  ws.columns = [
    { width: 7 }, { width: 46 }, { width: 15 }, { width: 9 }, { width: 12 }, { width: 11 }, { width: 12 },
    { width: 10 }, { width: 12 }, { width: 12 }, { width: 10 }, { width: 10 }, { width: 11 }, { width: 9 },
  ];
  titleRow(ws, '计划明细（上周累计）', 14, '按账户分组，消耗降序；「—」表示该计划无此项设置；出价/年龄/人群包为当前回读值');
  ws.addRow(['户', '计划名', '版位·目标', '组数', '出价（元）', '年龄', '人群包', '在投天', '消耗（元）', '展示', '点击', '点击率', '激活成本', '付费']);
  styleHeader(ws.getRow(3), 14);
  S.plans.forEach((p) => {
    ws.addRow([
      p.account, p.name, p.bucket, p.unitCount, p.bidText, p.ageText, p.population,
      p.activeDays === 0 ? '未起量' : p.activeDays,
      p.charge, p.aclick, p.bclick, p.ctr, p.cpa, p.pay,
    ]);
  });
  const totalRow = ws.addRow(['合计', `${S.plans.length} 个计划`, '', '', '', '', '', '', S.totals.charge, S.totals.aclick, S.totals.bclick, S.totals.ctr, S.totals.cpa, S.totals.pay]);
  bodyStyle(ws, 4, totalRow.number, 14, [9], [12]);
  ws.getColumn(2).alignment = { wrapText: false, vertical: 'middle', horizontal: 'left' };
  for (let r = 4; r <= totalRow.number; r += 1) {
    const c = ws.getRow(r).getCell(14);
    if (Number(c.value) === 0) c.font = { size: 10, color: { argb: 'FFC0392B' }, bold: true };
  }
  for (let i = 1; i <= 14; i += 1) {
    const c = totalRow.getCell(i);
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
  }
}

/* 写文件放到最后：需要先截图再把图插进「图表」页 */

/* ============================ HTML 曲线图 ============================ */
const echartsJs = fs.readFileSync(path.join(ROOT, 'node_modules', 'echarts', 'dist', 'echarts.min.js'), 'utf-8');

const dates = S.dates.map((d) => d.slice(5));
const bucketKeys = S.byBucket.map((b) => b.key).filter((k) => (S.bucketDaily[k] && Object.values(S.bucketDaily[k]).some((v) => v > 0)));

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>快手投放周报 · 11.23–11.29</title>
<style>
  :root { --red:#c0392b; --ink:#1f2328; --muted:#6b7280; --line:#e8eaed; --bg:#f6f7f9; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  .wrap { max-width: 1320px; margin: 0 auto; padding: 24px 20px 56px; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  .sub { color: var(--muted); font-size: 12px; margin-bottom: 18px; }
  .kpis { display:grid; grid-template-columns: repeat(6, 1fr); gap: 10px; margin-bottom: 20px; }
  .kpi { background:#fff; border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .kpi .l { font-size: 11px; color: var(--muted); }
  .kpi .v { font-size: 22px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi .u { font-size: 11px; color: var(--muted); margin-left: 3px; font-weight: 400; }
  .kpi.warn .v { color: var(--red); }
  .grid { display:grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:12px; padding:14px 16px 6px; }
  .card.wide { grid-column: 1 / -1; }
  .card h2 { font-size: 13px; margin: 0 0 2px; }
  .card p { font-size: 11px; color: var(--muted); margin: 0 0 6px; }
  .chart { width: 100%; height: 300px; }
  .chart.tall { height: 340px; }
  .notes { margin-top: 18px; background:#fff; border:1px solid var(--line); border-radius:12px; padding:16px 20px; }
  .notes h2 { font-size: 13px; margin: 0 0 10px; }
  .notes ol { margin:0; padding-left: 20px; font-size: 12.5px; line-height: 1.85; }
  .notes b { color: var(--red); }
  @media (max-width: 980px){ .kpis{grid-template-columns: repeat(3,1fr);} .grid{grid-template-columns:1fr;} .card.wide{grid-column:auto;} }
</style>
</head>
<body>
<div class="wrap">
  <h1>快手投放周报 · ${S.range.start} ~ ${S.range.end}</h1>
  <div class="sub">六账户（信息流·最大转化 / 信息流·激活 / 信息流·付费 / 搜索·激活 / 搜索·付费 / 周期稳投）｜口径：展示=素材曝光，点击率=点击/展示，激活成本=消耗/激活｜数据取自平台定稿｜上一周期（11.16–11.22）无投放，故不做周环比</div>

  <div class="kpis">
    <div class="kpi"><div class="l">消耗</div><div class="v">${f2(S.totals.charge)}<span class="u">元</span></div></div>
    <div class="kpi"><div class="l">展示</div><div class="v">${intf(S.totals.aclick)}</div></div>
    <div class="kpi"><div class="l">点击率</div><div class="v">${f2(S.totals.ctr)}<span class="u">%</span></div></div>
    <div class="kpi"><div class="l">激活</div><div class="v">${S.totals.act}<span class="u">个</span></div></div>
    <div class="kpi"><div class="l">激活成本</div><div class="v">${f2(S.totals.cpa)}<span class="u">元</span></div></div>
    <div class="kpi warn"><div class="l">付费</div><div class="v">${S.totals.pay}<span class="u">单 · 待排查</span></div></div>
  </div>

  <div class="grid">
    <div class="card wide">
      <h2>每日消耗与激活</h2>
      <p>柱=消耗（左轴）｜线=激活（右轴）。11-25 见顶后逐日回落，与每天重搭、夜间定时关停直接相关。</p>
      <div id="c1" class="chart tall"></div>
    </div>
    <div class="card">
      <h2>每日激活成本 vs 千展成本</h2>
      <p>激活成本 11-24 最低（15.39），11-27 最差（85.73）；千展成本随竞价环境走高。</p>
      <div id="c2" class="chart"></div>
    </div>
    <div class="card">
      <h2>各版位 · 目标 每日消耗结构</h2>
      <p>信息流激活是绝对主力；搜索两户合计仅占 13.7%，始终未起量。</p>
      <div id="c3" class="chart"></div>
    </div>
    <div class="card">
      <h2>测试轮次：消耗与激活成本</h2>
      <p>11-26 起连续四轮 CPA 走高（人群包 / 活动陪玩 / 年龄 18–35 / 全素材 5 元），需要回到 11-24–25 的组合。</p>
      <div id="c4" class="chart"></div>
    </div>
    <div class="card">
      <h2>素材策略：激活成本排序</h2>
      <p>低成本与 MCB 新素材最优；活动陪玩、历史爆款最差（单位：元/激活）。</p>
      <div id="c5" class="chart"></div>
    </div>
    <div class="card wide">
      <h2>出价档：拿量与成本的权衡</h2>
      <p>激活目标 5 元档消耗 1,877.58 却只拿到 43 个激活（CPA 43.66）；15 元档 CPA 24.41。付费目标 220 档优于 200 档。MCB 无出价成本最低。</p>
      <div id="c6" class="chart tall"></div>
    </div>
  </div>

  <div class="notes">
    <h2>关键结论</h2>
    <ol>
      <li><b>规模与节奏</b>：全周消耗 ${f2(S.totals.charge)} 元、激活 ${S.totals.act} 个、激活成本 ${f2(S.totals.cpa)} 元。消耗自 11-25 的 2,229.78 逐日降至 11-28 的 681.14，主因是每天重搭 + 夜间定时关停导致有效投放时长不足，不是计划跑不动。</li>
      <li><b>付费链路</b>：全周付费 0 单、注册 0，付费目标账户只能用激活成本近似评估。<b>这是本周最优先要解决的问题</b>，先核对回传事件与付费目标设置，否则付费户永远无法判断真实 ROI。</li>
      <li><b>版位</b>：信息流激活占 45%（CPA 31.80）、信息流付费 CPA 16.41；搜索两个户合计 1,129.09 元、CPA 22 左右但量级过小，暂不具备放量条件。</li>
      <li><b>出价</b>：激活目标 5 元档 CPA 43.66 反高于 15 元档 24.41——低出价降低的是拿量能力，没有改善成本；付费目标 220 档（CPA 14.69）明显优于 200 档（26.52）。</li>
      <li><b>素材</b>：低成本 10.71、新素材 MCB 15.80、全素材 24.64、爆款 Top3 52.52、活动陪玩 88.17、历史爆款 126.96（元/激活）。素材策略对成本的影响大于出价档位，下一步应把预算集中到低成本与新素材组合，同时用对照组验证（单变量、至少 24 小时、单计划 500 元起量）。</li>
    </ol>
  </div>
</div>
<script>
(function(){
  // 单图模式：URL 带 #only=c1,c2 时只保留指定图表，供无头浏览器截图插入 Excel
  var m = /only=([a-z0-9,]+)/.exec(location.hash || '');
  if (!m) return;
  var ids = m[1].split(',');
  document.body.style.background = '#fff';
  var wrap = document.querySelector('.wrap');
  wrap.style.maxWidth = 'none'; wrap.style.padding = '4px 10px 10px';
  document.querySelectorAll('.kpis, .notes, h1, .sub').forEach(function(e){ e.style.display = 'none'; });
  document.querySelectorAll('.card').forEach(function(c){
    var ch = c.querySelector('.chart');
    var keep = ch && ids.indexOf(ch.id) >= 0;
    if (!keep) { c.style.display = 'none'; return; }
    c.style.border = 'none'; c.style.padding = '0'; c.style.borderRadius = '0';
  });
  var g = document.querySelector('.grid');
  if (g) { g.style.display = 'block'; g.style.gap = '0'; }
})();
</script>
<script>${echartsJs}</script>
<script>
const C = { red:'#c0392b', orange:'#e8833a', blue:'#2f6fed', green:'#0e9f6e', purple:'#7c5cd6', gray:'#9aa4b2', teal:'#12a5a5' };
const dates = ${JSON.stringify(dates)};
const base = {
  grid: { left: 46, right: 46, top: 34, bottom: 30 },
  tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, textStyle:{fontSize:11} },
  legend: { top: 0, itemWidth: 10, itemHeight: 8, textStyle:{fontSize:11,color:'#4b5563'} },
  textStyle: { fontFamily: 'Microsoft YaHei, sans-serif' },
};
const axis = (name, extra) => Object.assign({ type:'value', name, nameTextStyle:{fontSize:10,color:'#9aa4b2'}, axisLabel:{fontSize:10,color:'#6b7280'}, splitLine:{lineStyle:{color:'#f0f1f3'}} }, extra||{});

const mk = (id, opt) => { const el = document.getElementById(id); const ch = echarts.init(el); ch.setOption(opt); window.addEventListener('resize', () => ch.resize()); };

/* 1 每日消耗 + 激活 */
mk('c1', Object.assign({}, base, {
  color: [C.red, C.blue],
  xAxis: { type:'category', data: dates, axisLabel:{fontSize:10,color:'#6b7280'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  yAxis: [ axis('消耗（元）'), axis('激活（个）', { splitLine:{show:false}, minInterval:1 }) ],
  series: [
    { name:'消耗', type:'bar', barWidth: 26, data: ${JSON.stringify(S.daily.map((d) => d.charge))}, itemStyle:{ borderRadius:[4,4,0,0], color: new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:'#e05a4a'},{offset:1,color:'#f0a89c'}]) }, label:{show:true,position:'top',fontSize:10,color:'#c0392b',formatter:(p)=>p.value} },
    { name:'激活', type:'line', yAxisIndex:1, smooth:true, symbolSize:6, lineStyle:{width:2.5}, data: ${JSON.stringify(S.daily.map((d) => d.act))} },
  ],
}));

/* 2 CPA + CPM */
mk('c2', Object.assign({}, base, {
  color: [C.red, C.gray],
  xAxis: { type:'category', data: dates, axisLabel:{fontSize:10,color:'#6b7280'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  yAxis: [ axis('激活成本（元）'), axis('千展成本（元）', { splitLine:{show:false} }) ],
  series: [
    { name:'激活成本', type:'line', smooth:true, symbolSize:6, lineStyle:{width:2.5}, areaStyle:{opacity:0.06}, data: ${JSON.stringify(S.daily.map((d) => d.cpa))} },
    { name:'千展成本', type:'line', yAxisIndex:1, smooth:true, symbolSize:5, lineStyle:{width:1.8,type:'dashed'}, data: ${JSON.stringify(S.daily.map((d) => d.cpm))} },
  ],
}));

/* 3 版位×目标 每日消耗 */
const bucketKeys = ${JSON.stringify(bucketKeys)};
const bucketDaily = ${JSON.stringify(S.bucketDaily)};
const palette = [C.red, C.orange, C.blue, C.green, C.purple, C.teal, C.gray, '#8d6e63'];
mk('c3', Object.assign({}, base, {
  color: palette,
  xAxis: { type:'category', data: dates, axisLabel:{fontSize:10,color:'#6b7280'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  yAxis: axis('消耗（元）'),
  series: bucketKeys.map((k) => ({
    name: k, type:'bar', stack:'total', barWidth: 30,
    data: dates.map((d) => (bucketDaily[k] && bucketDaily[k]['2026-' + d]) || 0),
    emphasis: { focus:'series' },
  })),
}));

/* 4 测试轮次 */
const rounds = ${JSON.stringify(S.byRound.map((r) => r.key))};
const roundCharge = ${JSON.stringify(S.byRound.map((r) => r.charge))};
const roundCpa = ${JSON.stringify(S.byRound.map((r) => r.cpa))};
mk('c4', Object.assign({}, base, {
  color: [C.blue, C.red],
  xAxis: { type:'category', data: rounds, axisLabel:{fontSize:10,color:'#6b7280'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  yAxis: [ axis('消耗（元）'), axis('激活成本（元）', { splitLine:{show:false} }) ],
  series: [
    { name:'消耗', type:'bar', barWidth: 22, data: roundCharge, itemStyle:{ borderRadius:[4,4,0,0], color:'#cfe0ff' } },
    { name:'激活成本', type:'line', yAxisIndex:1, smooth:true, symbolSize:6, lineStyle:{width:2.5}, data: roundCpa },
  ],
}));

/* 5 素材策略 CPA 横向条形 */
const strat = ${JSON.stringify(S.byStrategy.map((b) => ({ k: b.key, cpa: b.cpa, charge: b.charge })).filter((x) => x.cpa != null).sort((a, b) => a.cpa - b.cpa))};
mk('c5', {
  grid: { left: 76, right: 60, top: 18, bottom: 24 },
  tooltip: { trigger:'axis', axisPointer:{type:'shadow'}, textStyle:{fontSize:11}, formatter:(p)=>{ const i=p[0].dataIndex; return strat[i].k + '<br/>激活成本 ' + strat[i].cpa + ' 元<br/>消耗 ' + strat[i].charge + ' 元'; } },
  textStyle: { fontFamily: 'Microsoft YaHei, sans-serif' },
  xAxis: axis('元/激活'),
  yAxis: { type:'category', data: strat.map((x) => x.k), axisLabel:{fontSize:10,color:'#4b5563'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  series: [{
    type:'bar', barWidth: 16, data: strat.map((x) => ({ value: x.cpa, itemStyle:{ color: x.cpa <= 20 ? C.green : x.cpa <= 60 ? C.orange : C.red, borderRadius:[0,4,4,0] } })),
    label:{ show:true, position:'right', fontSize:10, color:'#4b5563', formatter:(p)=>p.value },
  }],
});

/* 6 出价档 CPA 横向条形（附消耗） */
const bids = ${JSON.stringify(S.byBid.map((b) => ({ k: b.key, charge: b.charge, cpa: b.cpa, act: b.act })).filter((b) => b.cpa != null).sort((a, b) => a.cpa - b.cpa))};
mk('c6', {
  grid: { left: 96, right: 118, top: 18, bottom: 28 },
  tooltip: { trigger:'axis', axisPointer:{type:'shadow'}, textStyle:{fontSize:11}, formatter:(p)=>{ const b=bids[p[0].dataIndex]; return b.k + '<br/>激活成本 ' + b.cpa + ' 元<br/>消耗 ' + b.charge + ' 元｜激活 ' + b.act + ' 个'; } },
  textStyle: { fontFamily: 'Microsoft YaHei, sans-serif' },
  xAxis: axis('元 / 激活'),
  yAxis: { type:'category', data: bids.map((b) => b.k), axisLabel:{fontSize:10,color:'#4b5563'}, axisTick:{show:false}, axisLine:{lineStyle:{color:'#e8eaed'}} },
  series: [{
    type:'bar', barWidth: 14,
    data: bids.map((b) => ({ value: b.cpa, itemStyle:{ color: b.k.indexOf('激活') === 0 ? (b.cpa <= 20 ? C.green : b.cpa <= 60 ? C.orange : C.red) : b.k.indexOf('付费') === 0 ? C.blue : C.purple, borderRadius:[0,4,4,0] } })),
    label:{ show:true, position:'right', fontSize:10, color:'#4b5563',
      formatter:(p)=>{ const b=bids[p.dataIndex]; return b.cpa + ' 元／消耗 ' + b.charge + ' 元'; } },
  }],
});
</script>
</body>
</html>`;

fs.writeFileSync(HTML, html, 'utf-8');
console.log('已生成 HTML →', HTML);

/* ============================ 截图 → 插入 Excel 图表页 ============================ */
const { spawnSync } = require('child_process');
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));

const SHOT_DIR = path.join(ROOT, '.runtime', 'tmp', 'shot');
const CHARTS = [
  { id: 'c1', title: '每日消耗与激活', w: 980, h: 470 },
  { id: 'c2', title: '每日激活成本与千展成本', w: 980, h: 430 },
  { id: 'c3', title: '各版位·目标 每日消耗结构', w: 980, h: 430 },
  { id: 'c4', title: '测试轮次：消耗与激活成本', w: 980, h: 430 },
  { id: 'c5', title: '素材策略：激活成本排序', w: 980, h: 400 },
  { id: 'c6', title: '出价档：消耗与激活成本', w: 980, h: 470 },
];

function shoot() {
  if (!CHROME) {
    console.log('未找到 Chrome/Edge，跳过图表截图');
    return [];
  }
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const url = 'file:///' + HTML.replace(/\\/g, '/');
  const out = [];
  for (const c of CHARTS) {
    const png = path.join(SHOT_DIR, `${c.id}.png`);
    if (fs.existsSync(png)) fs.unlinkSync(png);
    const res = spawnSync(
      CHROME,
      ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
        `--window-size=${c.w},${c.h}`, `--screenshot=${png}`, `${url}#only=${c.id}`],
      { timeout: 60000, encoding: 'utf-8' },
    );
    if (fs.existsSync(png) && fs.statSync(png).size > 5000) out.push({ ...c, png });
    else console.log(`  ${c.id} 截图失败 ${(res.stderr || '').slice(0, 120)}`);
  }
  console.log(`截图完成 ${out.length}/${CHARTS.length}`);
  return out;
}

const shots = shoot();

if (shots.length) {
  const ws = wb.addWorksheet('图表', { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 3 }, { width: 130 }];
  ws.mergeCells('A1:B1');
  const t = ws.getCell('A1');
  t.value = `快手投放周报图表 · ${S.range.start} ~ ${S.range.end}`;
  t.font = { bold: true, size: 15, color: { argb: RED } };
  ws.getRow(1).height = 30;
  let row = 3;
  shots.forEach((c) => {
    const imgId = wb.addImage({ filename: c.png, extension: 'png' });
    const dispW = 880;
    const dispH = Math.round((dispW / c.w) * c.h);
    ws.addImage(imgId, { tl: { col: 1, row: row - 1 }, ext: { width: dispW, height: dispH } });
    row += Math.ceil(dispH / 20) + 2;
  });
}

fs.mkdirSync(path.dirname(XLSX), { recursive: true });
wb.xlsx.writeFile(XLSX).then(() => console.log('已生成 Excel →', XLSX));
