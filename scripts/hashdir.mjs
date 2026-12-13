#!/usr/bin/env node
// 跨平台目录摘要（施工图 §30 v2.0 跨平台哈希验证）
//
// 不用 shasum/sha256sum/certutil：三平台可执行文件不同、输出格式不同，
// 一旦走 shell 就注定"看起来一致其实没比"。这里只用 node:crypto，
// 同一份代码在 macOS / Windows / Linux 上算出同一个数。
//
// 用法：node scripts/hashdir.mjs <dir> [--json]
//   → 输出 "<hash> <pages>"（pages = PNG 个数）；--json 输出 {"hash":..,"pages":..,"files":..}
//
// 摘要口径必须与 verify.sh 的 hash_dir 完全一致：
//   1. 排除 manifest.json（含本地路径，跨目录必然不同）
//   2. 以「相对路径 + 内容哈希」为一行，按行排序后再摘要
//   3. 相对路径统一用 '/'，杜绝 Windows 反斜杠把同一棵树算成两棵树
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = process.argv[2];
if (!dir) {
  console.error('用法：node scripts/hashdir.mjs <dir> [--json]');
  process.exit(2);
}
if (!fs.existsSync(dir)) {
  console.error(`✗ 目录不存在：${dir}`);
  process.exit(2);
}

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.isFile() && e.name !== 'manifest.json') files.push(p);
  }
})(dir);

const lines = files.map((p) => {
  const rel = path.relative(dir, p).split(path.sep).join('/');
  const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  return `${rel} ${h}`;
});
lines.sort();

const hash = crypto.createHash('sha256').update(lines.join('\n') + '\n').digest('hex');
const pages = files.filter((p) => p.toLowerCase().endsWith('.png')).length;

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ hash, pages, files: files.length }, null, 0));
} else {
  console.log(`${hash} ${pages}`);
}
