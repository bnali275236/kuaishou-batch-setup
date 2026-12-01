/**
 * 青松广告知识问答 —— 本地快捷入口
 *
 * 包装用户安装的 skill：~/.workbuddy/skills/kuaishou-ads-qingsong-skills
 * 用途：查平台官方口径（素材规格、广告位枚举、定向/跑量建议、审核规范等）。
 * 注意：只做知识问答，拿不到账户数据、不能改计划；接口层细节仍以实测为准。
 *
 * 用法：
 *   node tools/ask-qs.cjs "信息流视频素材的码率和时长要求"
 *   node tools/ask-qs.cjs --think "MCB 计划创建有什么前提"
 */
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const SKILL = path.join(os.homedir(), '.workbuddy', 'skills', 'kuaishou-ads-qingsong-skills', 'scripts', 'chat.js');

const argv = process.argv.slice(2);
const enableThink = argv.includes('--think');
const query = argv.filter((a) => a !== '--think').join(' ').trim();

if (!query) {
  console.error('用法: node tools/ask-qs.cjs [--think] "<问题>"');
  process.exit(1);
}

const req = JSON.stringify({ query, enable_think: enableThink });
const r = spawnSync(process.execPath, [SKILL, req], { encoding: 'utf8', timeout: 180000 });

if (r.stdout) process.stdout.write(r.stdout);
if (r.stderr) process.stderr.write(r.stderr);
if (r.status === 2 || r.status === 3) {
  console.error('\n[提示] app-key 未配置，先运行：node ' + path.join(path.dirname(SKILL), 'setup_token.js') + ' "<APP_KEY>"');
}
process.exit(r.status ?? 5);
