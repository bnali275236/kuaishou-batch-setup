/* eslint-disable */
/**
 * 夜间定时全量暂停 + 钉钉播报
 *
 * 用途：用户说「今晚 12 点暂停所有计划」时挂一次性定时任务，到点执行本脚本。
 * 链路：ensureBackend()（后端没在线先自愈拉起）→ pause-all.cjs（逐户暂停 + 回读核验）
 *       → 结果推送钉钉私人小群（monitor.config.json 的 dingtalk.groupId）。
 *
 * 说明：周期稳投计划平台禁止 API 启停（401000），会如实报失败，不算脚本异常。
 *       A8 自动重开已拆除（ensureRunning=false），暂停后不会被巡检拉回。
 *
 * 用法：
 *   node tools/stop-all-night.cjs                    # 真暂停 + 推送
 *   node tools/stop-all-night.cjs --dry              # 只看不暂停、不推送
 *   node tools/stop-all-night.cjs --accounts=130483619,130483620
 *   node tools/stop-all-night.cjs --quiet            # 不打印卡片内容
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ensureBackend } = require('./ensure-backend.cjs');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'monitor.config.json'), 'utf-8'));
const DRY = process.argv.includes('--dry');
const QUIET = process.argv.includes('--quiet');
const ACCOUNTS_ARG = (process.argv.find((a) => a.startsWith('--accounts=')) || '').split('=')[1] || '';

const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
const log = (m) => console.log(`[${hhmm}] ${m}`);

function pushDingtalk(card) {
  if (!QUIET) console.log('--- 卡片 ---\n' + card + '\n-----------');
  if (DRY || !CFG.dingtalk || !CFG.dingtalk.enabled) {
    log('未推送（dry 或 dingtalk.enabled=false）');
    return { ok: true, skipped: true };
  }
  const target = CFG.dingtalk.groupId || CFG.dingtalk.group;
  const res = spawnSync(
    process.execPath,
    [
      process.env.DWS_JS ||
        path.join(
          process.env.USERPROFILE || process.env.HOME || '',
          '.workbuddy/binaries/node/cli-connector-packages/node_modules/dingtalk-workspace-cli/bin/dws.js',
        ),
      'chat', '+send-to-group', '--group', target, '--content', card, '--yes', '--format', 'json',
    ],
    { encoding: 'utf-8', timeout: 60000 },
  );
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  const ok = res.status === 0 && !/"success"\s*:\s*false/.test(out);
  log(`钉钉推送${ok ? '成功' : '失败'}：${out.replace(/\s+/g, ' ').slice(0, 200)}`);
  return { ok, out };
}

(async () => {
  const started = Date.now();
  try {
    await ensureBackend();
  } catch (e) {
    log(`后端自愈失败（继续尝试）：${e.message}`);
  }

  const args = [path.join(__dirname, 'pause-all.cjs')];
  if (DRY) args.push('--dry');
  if (ACCOUNTS_ARG) args.push('--accounts', ACCOUNTS_ARG);

  log('开始全量暂停…');
  const res = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf-8', timeout: 600000 });
  const out = ((res.stdout || '') + (res.stderr || '')).trim();
  console.log(out);

  const lines = out
    .split(/\r?\n/)
    .filter((l) => /^\s{2}\S/.test(l))
    .map((l) => l.trim());
  const failed = lines.filter((l) => /失败|异常|仍有|失败：/.test(l));
  const secs = ((Date.now() - started) / 1000).toFixed(0);

  const card = [
    `🛑 ${DRY ? '[DRY] ' : ''}定时全量暂停 · ${hhmm} 执行（耗时 ${secs}s）`,
    '',
    ...(lines.length ? lines.map((l) => `· ${l}`) : ['· 未读到任何账户结果，请查看日志']),
    '',
    failed.length ? `⚠️ 有 ${failed.length} 户未完全暂停，明细见上` : '✅ 全部账户已确认暂停',
    '注：周期稳投计划平台禁止 API 启停，需人工到平台关停；A8 自动重开已关闭，暂停后不会被巡检拉回。',
  ].join('\n');

  const r = pushDingtalk(card);
  log(r.ok ? '完成' : '推送失败，但暂停动作已执行');
})().catch((e) => {
  console.error('FATAL', e.message);
  try {
    pushDingtalk(`❌ 定时全量暂停失败：${e.message.slice(0, 200)}\n需人工到工作台确认计划状态。`);
  } catch {
    /* ignore */
  }
  process.exit(1);
});
