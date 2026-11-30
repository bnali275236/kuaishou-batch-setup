/**
 * 通用素材上传（共享视频库：只传一个户，默认 618）
 * 用法：node tools/upload-new.cjs --dir=1127 [--adv=130483618] [--dry] [--no-profile]
 *
 * 文件名规范化规则：
 *  - 去扩展名
 *  - 去掉括号外的多余空格
 *  - "(1)" / " (1)" / "-(1)" → "-1"
 *  - 连续连字符 "--" 压成一个 "-"
 *  - 首尾连字符去掉
 */
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:7801';
const arg = (k, def) => {
  const pre = k + '=';
  const hit = process.argv.find((a) => a.startsWith(pre));
  return hit ? hit.slice(pre.length) : def;
};
const ADV = arg('--adv', '130483618');
const DIRNAME = arg('--dir', '1127');
const DIR = path.isAbsolute(DIRNAME) ? DIRNAME : `D:/.A/盼之电竞/剪辑素材/${DIRNAME}`;
const DRY = process.argv.includes('--dry');
const PUSH = !process.argv.includes('--no-profile');

function normName(file) {
  let n = file.replace(/\.[^.]+$/, '');
  n = n.replace(/\(\s*(\d+)\s*\)/g, '-$1'); // (1) → -1
  n = n.replace(/[\s\u3000]+/g, ''); // 去所有空白
  n = n.replace(/-{2,}/g, '-'); // 连续连字符
  n = n.replace(/^-+|-+$/g, ''); // 首尾
  return n;
}

(async () => {
  if (!fs.existsSync(DIR)) {
    console.log(`❌ 目录不存在：${DIR}`);
    process.exit(1);
  }
  const files = fs
    .readdirSync(DIR)
    .filter((f) => /\.(mp4|mov|flv|mkv)$/i.test(f))
    .sort();
  if (!files.length) {
    console.log('目录内没有视频文件');
    return;
  }

  // 先看平台已有素材（按名字去重，避免重复上传）
  let existing = new Set();
  try {
    const r = await fetch(`${BASE}/api/plan/assets/videos?advertiserId=${ADV}`, {
      signal: AbortSignal.timeout(120000),
    }).then((x) => x.json());
    const list = Array.isArray(r) ? r : r.rows || r.list || r.data || [];
    list.forEach((v) => {
      const n = v.name || v.photoName || v.photo_name;
      if (n) existing.add(String(n).trim());
    });
    console.log(`账户 ${ADV} 现有素材 ${list.length} 条`);
  } catch (e) {
    console.log(`⚠️ 素材列表读取失败（不影响上传）：${String(e.message).slice(0, 80)}`);
  }

  let ok = 0;
  let skip = 0;
  let fail = 0;
  for (const file of files) {
    const name = normName(file);
    const abs = path.join(DIR, file);
    const size = fs.statSync(abs).size;
    const mb = (size / 1048576).toFixed(1);

    if (existing.has(name)) {
      console.log(`⏭  ${name} 已存在，跳过`);
      skip++;
      continue;
    }
    if (DRY) {
      console.log(`[DRY] ${file} (${mb}MB) → ${name}`);
      continue;
    }

    const qs = new URLSearchParams({
      advertiserId: ADV,
      name,
      fileName: name + '.mp4',
    });
    if (PUSH) qs.set('pushToProfile', '1');

    try {
      const buf = fs.readFileSync(abs);
      const res = await fetch(`${BASE}/api/plan/assets/videos/upload?${qs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
        signal: AbortSignal.timeout(600000),
      });
      const text = await res.text();
      let j;
      try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 200) }; }
      const photoId = j.photoId || j.photo_id || j.id || (j.data && (j.data.photoId || j.data.photo_id));
      const good = res.ok && !(j.statusCode >= 400) && photoId;
      if (good) {
        ok++;
        console.log(`✓ ${name} (${mb}MB) → photo_id ${photoId}`);
      } else {
        fail++;
        console.log(`❌ ${name} (${mb}MB) → ${JSON.stringify(j).slice(0, 240)}`);
      }
    } catch (e) {
      fail++;
      console.log(`❌ ${name} (${mb}MB) 异常：${String(e.message).slice(0, 160)}`);
    }
  }
  console.log(`\n汇总：成功 ${ok} / 跳过 ${skip} / 失败 ${fail} / 共 ${files.length}`);
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
