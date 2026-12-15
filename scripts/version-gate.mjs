#!/usr/bin/env node
// E1 版本一致性闸门：发布前校验三处版本真相源一致。
//   package.json.version  ← npm / electron-builder 拿这个
//   src/version.ts        ← compiler / adapters / mcp 拿这个
//   README 首屏「当前 vX.Y.Z」 ← 给用户看的
// 若有 git tag 且指向当前 commit，也要求 tag 版本一致（发布后 tag 才存在）。
// 任一处漂移即 exit 1 —— 历史上 tag 落后两个 commit、客户拿到旧包就是这么来的。
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

const pkg = JSON.parse(read('package.json')).version;
const vts = read('src/version.ts').match(/VERSION\s*=\s*['"]([^'"]+)['"]/)?.[1] || '';
const readme = read('README.md').match(/当前\s*\*\*v?([0-9]+\.[0-9]+\.[0-9]+)\*\*/)?.[1] || '';

const problems = [];
if (!pkg) problems.push('package.json 缺 version');
if (!vts) problems.push('src/version.ts 缺 VERSION 常量');
if (!readme) problems.push('README 首屏缺「当前 vX.Y.Z」版本串');
if (pkg && vts && pkg !== vts) problems.push(`package.json(${pkg}) ≠ version.ts(${vts})`);
if (pkg && readme && pkg !== readme) problems.push(`package.json(${pkg}) ≠ README(${readme})`);

// tag 校验：仅当 HEAD 上有 v* tag 时检查，避免开发期误报
let tag = '';
try {
  tag = execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], { cwd: ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch { /* 当前 commit 没打 tag —— 开发期正常，静默跳过 */ }
if (tag && /^v/.test(tag)) {
  const tv = tag.slice(1);
  if (pkg && tv !== pkg) problems.push(`git tag(${tv}) ≠ package.json(${pkg})`);
}

console.log(`版本真相源：package.json=${pkg} · version.ts=${vts} · README=${readme}${tag ? ` · tag=${tag}` : ''}`);
if (problems.length) {
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log('✓ 版本一致');
