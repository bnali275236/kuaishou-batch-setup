/**
 * 上传 1125 文件夹新增素材（共享视频库：只传一个户，默认 618）
 * 用法：node tools/upload-1125-new.cjs [--dry]
 */
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:7801';
const ADV = '130483618';
const DIR = 'D:/.A/盼之电竞/剪辑素材/1125';
const DRY = process.argv.includes('--dry');

/** 文件名脏 → 规范素材名（去扩展名、清空格括号） */
const FILES = [
  { file: '1125-盼之电竞-AI真人口播- (1).mp4', name: '1125-盼之电竞-AI真人口播-1' },
  { file: '1125-盼之电竞-AI真人口播- (2).mp4', name: '1125-盼之电竞-AI真人口播-2' },
  { file: '1125-盼之电竞-活动-1.mp4', name: '1125-盼之电竞-活动-1' },
];

(async () => {
  for (const f of FILES) {
    const abs = path.join(DIR, f.file);
    if (!fs.existsSync(abs)) {
      console.log(`❌ 文件不存在：${f.file}`);
      continue;
    }
    const size = fs.statSync(abs).size;
    if (DRY) {
      console.log(`[DRY] ${f.file} (${(size / 1048576).toFixed(1)}MB) → ${f.name}`);
      continue;
    }
    const qs = new URLSearchParams({
      advertiserId: ADV,
      name: f.name,
      fileName: f.name + '.mp4',
      pushToProfile: '1',
    });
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
    const ok = res.ok && !(j.statusCode >= 400);
    console.log(`${ok ? '✓' : '❌'} ${f.name} (${(size / 1048576).toFixed(1)}MB) → ${ok ? (j.photoId || j.id || j.photo_id || JSON.stringify(j).slice(0, 120)) : JSON.stringify(j).slice(0, 200)}`);
  }
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
