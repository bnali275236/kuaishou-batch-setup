/* eslint-disable */
/**
 * 620 账户（130483620）今晚限时投放的半小时数据推送
 *
 * 由定时任务每 30 分钟调用一次（20:30 ~ 23:30），拉今日实时数据并推钉钉私群。
 * 口径：消耗/展示(aclick)/点击(bclick)/激活/付费 + 成本；最近 1 小时增量。
 * 用法：node tools/push-620-halfhour.cjs [--dry] [--date=YYYY-MM-DD]
 *   --date 指定播报日期（缺省=今天）。跨零点跑「当晚最终数据」时必须显式传前一天，
 *   否则 today 已翻页会推出一张全零卡片。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'monitor.config.json'), 'utf-8'));
const API = CFG.api;
const ADVERTISER_ID = '130483620';
const DRY = process.argv.includes('--dry');
const DWS_JS =
  process.env.DWS_JS ||
  path.join(
    process.env.USERPROFILE || process.env.HOME || '',
    '.workbuddy/binaries/node/cli-connector-packages/node_modules/dingtalk-workspace-cli/bin/dws.js',
  );

const now = new Date();
const dateArg = (process.argv.find((a) => a.startsWith('--date=')) || '').split('=')[1];
const ymd =
  dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg)
    ? dateArg
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const isToday = ymd === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
const log = (m) => console.log(`[${hhmm}] ${m}`);
const yuan = (n) => (n == null || !Number.isFinite(n) ? '—' : (Math.round(n * 100) / 100).toFixed(2));
const cost = (c, n) => (n > 0 ? yuan(c / n) : '—');

async function api(p, body) {
  const res = await fetch(API + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`${p} → HTTP ${res.status} ${txt.slice(0, 200)}`);
  return JSON.parse(txt);
}

function pushDingtalk(card) {
  if (DRY || !CFG.dingtalk.enabled) {
    console.log('--- 未推送（dry）---\n' + card);
    return { ok: true, skipped: true };
  }
  const target = CFG.dingtalk.groupId || CFG.dingtalk.group;
  const res = spawnSync(
    process.execPath,
    [DWS_JS, 'chat', '+send-to-group', '--group', target, '--content', card, '--yes', '--format', 'json'],
    { encoding: 'utf-8', timeout: 60000 },
  );
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  const ok = res.status === 0 && !/"success"\s*:\s*false/.test(out);
  log(`推送${ok ? '成功' : '失败'}：${out.replace(/\s+/g, ' ').slice(0, 300)}`);
  return { ok, out };
}

(async () => {
  // 今日累计（实时）
  const ov = await api('/api/report/overview', {
    advertiserIds: [ADVERTISER_ID],
    startDate: ymd,
    endDate: ymd,
    granularity: 'DAILY',
  });
  const t = ov.totals || {};
  const charge = t.charge || 0;
  const act = t.activation || 0;
  const reg = t.registerCount || 0;
  const pay = t.payCount || 0;
  const aclick = t.aclick || 0;
  const bclick = t.bclick || 0;
  const conv = t.conversionNum || 0;

  // 分时（最近 1 小时增量）
  let lastHourLine = '最近1小时：无数据';
  try {
    const tr = await api('/api/report/trend', { advertiserIds: [ADVERTISER_ID], date: ymd });
    const series = tr.series || tr.hours || tr.data || {};
    const arr = Array.isArray(series) ? series : Object.values(series);
    const withData = arr
      .filter((x) => (x.charge ?? 0) > 0 || (x.activation ?? 0) > 0)
      .sort((a, b) => String(a.hour ?? a.statHour ?? '').localeCompare(String(b.hour ?? b.statHour ?? '')));
    const last = withData[withData.length - 1];
    if (last) {
      const h = last.hour ?? last.statHour;
      lastHourLine = `最近有消耗时段 ${h} 点：消耗 ${yuan(last.charge)}，激活 ${last.activation ?? 0}，付费 ${last.payCount ?? 0}`;
    }
  } catch (e) {
    lastHourLine = `最近1小时：读取失败（${String(e.message).slice(0, 80)}）`;
  }

  // 出价/预算实时读平台，不在卡片里写死（2026-11-24 教训：硬编码导致播报与实操不一致）
  let bidYuan = null;
  let planBudgetText = '—';
  let acctBudgetYuan = null;
  try {
    const units = await api('/api/manage/structure', { advertiserId: ADVERTISER_ID, level: 'unit' });
    const bids = (Array.isArray(units) ? units : []).map((u) => u.bidYuan).filter((b) => Number.isFinite(b));
    if (bids.length) {
      const uniq = [...new Set(bids)];
      bidYuan = uniq.length === 1 ? uniq[0] : `${Math.min(...bids)}~${Math.max(...bids)}`;
    }
    const camps = await api('/api/manage/structure', { advertiserId: ADVERTISER_ID, level: 'campaign' });
    const bs = (Array.isArray(camps) ? camps : []).map((c) => c.dayBudgetYuan);
    planBudgetText = bs.every((b) => b === 0) ? '不限' : `${bs.join('/')} 元`;
  } catch (e) {
    log(`读取出价/计划预算失败：${String(e.message).slice(0, 80)}`);
  }
  try {
    const ab = await api('/api/manage/advertiser-budget/get', { advertiserId: ADVERTISER_ID });
    const li = Number(ab?.day_budget);
    if (Number.isFinite(li) && li > 0) acctBudgetYuan = li / 1000;
  } catch (e) {
    log(`读取账户预算失败：${String(e.message).slice(0, 80)}`);
  }

  const budgetLine =
    acctBudgetYuan == null
      ? `> 出价 ${bidYuan ?? '—'} 元｜时段今晚 20:00-24:00｜计划预算 ${planBudgetText}｜账户预算读取失败`
      : `> 出价 ${bidYuan ?? '—'} 元｜时段今晚 20:00-24:00｜计划预算 ${planBudgetText}｜账户预算 ${yuan(acctBudgetYuan)}（已用 ${yuan(charge)}，进度 ${Math.min(100, Math.round((charge / acctBudgetYuan) * 100))}%）`;

  const card = [
    `### 620 付费户 限时投放播报（${isToday ? hhmm : `${ymd} 全天最终`}）`,
    `- 消耗：**${yuan(charge)} 元**`,
    `- 展示：${aclick}　点击：${bclick}　转化：${conv}`,
    `- 激活：${act}（激活成本 ${cost(charge, act)} 元）`,
    `- 付费：${pay}（付费成本 ${cost(charge, pay)} 元）`,
    `- 监测注册回传：${reg}`,
    `- ${lastHourLine}`,
    '',
    budgetLine,
  ].join('\n');

  log(`今日累计：消耗 ${yuan(charge)} 激活 ${act} 付费 ${pay}`);
  pushDingtalk(card);
})().catch((e) => {
  console.error('[push-620] 失败：', e.message);
  process.exit(1);
});
