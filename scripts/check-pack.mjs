#!/usr/bin/env node
// 打包静态资源守门（v3.0）：回答「静态资源到底有没有打进包」。
//
// 两种模式：
//   node scripts/check-pack.mjs --source
//       打包前：源目录里的静态资源清单 + package.json files/build.files 是否覆盖
//   node scripts/check-pack.mjs [release 目录，默认 release]
//       打包后：递归找 app.asar，用 @electron/asar 列清单，逐项断言关键静态资源在包内
//
// 为什么要它：客户反馈「图片块用不了」，第一反应就是「静态资源没打进包」。
// 没有这道检查，每次发版只能靠人拆包看 —— 这次拆完发现包里有图但运行时读不到，
// 下次可能真的漏打。把「在不在包里」变成可执行的断言，而不是一句解释。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const KEY_FILES = [
  'templates/assets/notebook.svg',
  'templates/photo-notes.md',
  'examples/assets/story-cover.svg',
  'templates/assets/placeholder-image.svg',
  'assets/fonts/sans-400.woff2',
  'dist/studio.js',
  'electron/preload.js',
];

function sourceCheck() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  const problems = [];
  for (const f of ['templates', 'examples', 'assets']) {
    if (!pkg.files?.includes(f)) problems.push(`package.json files 缺 ${f}`);
    if (!pkg.build?.files?.includes(`${f}/**/*`)) problems.push(`build.files 缺 ${f}/**/*`);
  }
  for (const rel of KEY_FILES) {
    if (!fs.existsSync(path.join(ROOT, rel))) problems.push(`源目录缺静态资源：${rel}`);
  }
  const tplCount = fs.readdirSync(path.join(ROOT, 'templates')).filter((f) => f.endsWith('.md')).length;
  if (tplCount < 16) problems.push(`模板数量异常：${tplCount}（应为 16）`);
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log(`静态资源清单齐全：${KEY_FILES.length} 个关键文件 + ${tplCount} 份模板；打包配置已覆盖 templates / examples / assets`);
}

function loadAsar() {
  try { return require('@electron/asar'); } catch { /* 静默：pnpm 严格布局下走下面的显式查找 */ }
  const pnpmDir = path.join(ROOT, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    for (const d of fs.readdirSync(pnpmDir)) {
      if (!d.startsWith('@electron+asar@')) continue;
      const p = path.join(pnpmDir, d, 'node_modules', '@electron', 'asar');
      if (fs.existsSync(p)) return require(p);
    }
  }
  throw new Error('找不到 @electron/asar：请先 pnpm install（或 pnpm add -D @electron/asar）');
}

function findAsars(dir, depth = 0, out = []) {
  if (depth > 6 || !fs.existsSync(dir)) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) findAsars(p, depth + 1, out);
    else if (e.name === 'app.asar') out.push(p);
  }
  return out;
}

function packCheck(target) {
  const asar = loadAsar();
  const asars = fs.existsSync(target) && target.endsWith('.asar') ? [target] : findAsars(target);
  if (!asars.length) {
    console.error(`  ✗ 在 ${target} 下没找到 app.asar —— 打包没产出或输出目录不对`);
    process.exit(1);
  }
  const tplSrc = fs.readdirSync(path.join(ROOT, 'templates')).filter((f) => f.endsWith('.md'));
  for (const file of asars) {
    const list = asar.listPackage(file);
    const set = new Set(list.map((x) => x.replace(/\\/g, '/')));
    const problems = [];
    for (const rel of KEY_FILES) {
      if (!set.has('/' + rel)) problems.push(`缺 ${rel}`);
    }
    for (const f of tplSrc) {
      if (!set.has('/templates/' + f)) problems.push(`缺模板 templates/${f}`);
    }
    if (problems.length) {
      console.error(`  ✗ ${file} 静态资源不完整：`);
      for (const p of problems) console.error(`      - ${p}`);
      process.exit(1);
    }
    console.log(`  ✓ ${path.relative(process.cwd(), file) || file}：${KEY_FILES.length} 个关键文件 + ${tplSrc.length} 份模板 + 字体/示例图齐全（共 ${list.length} 条目）`);
  }
  console.log(`打包静态资源校验通过：${asars.length} 个 app.asar`);
}

const args = process.argv.slice(2);
if (args.includes('--source')) sourceCheck();
else packCheck(path.resolve(ROOT, args.find((a) => !a.startsWith('-')) || 'release'));
