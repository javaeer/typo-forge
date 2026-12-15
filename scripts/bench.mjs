#!/usr/bin/env node
// F1 性能基线：固定样例，记录编译耗时/页数/产物字节，落 JSON 供看趋势。
// CI 只记录不卡阈值（性能波动是常态），人工对比趋势才不会被偶发抖动误伤。
// 用法：node scripts/bench.mjs [--json out.json]
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { compileToPlan, loadTheme } = require(path.join(ROOT, 'dist/compiler.js'));

const sizeArg = process.argv.indexOf('--json');
const outFile = sizeArg >= 0 ? process.argv[sizeArg + 1] : '';
const token = loadTheme('editorial');
const now = () => Number(process.hrtime.bigint() / 1000n) / 1000; // ms

// 合成 N 页文档：每页一个标题 + 若干段，模拟真实文稿密度
function synth(n) {
  const parts = [`# 性能基准 · ${n} 页\n`];
  for (let i = 1; i <= n; i++) {
    parts.push(`## 第 ${i} 节\n\n这是第 ${i} 节的正文，用于测量分页与布局的固定负载。`);
    parts.push('一段包含**强调**、*斜体*与`行内代码`的文字，还有一段普通叙述用来撑满高度。');
  }
  return parts.join('\n\n');
}

const results = [];
for (const pages of [10, 50, 200]) {
  const md = synth(pages);
  const t0 = now();
  const { plan } = compileToPlan(md, token, 'bench.md');
  const compileMs = now() - t0;
  results.push({ case: `compile-${pages}p`, pages: plan.pages.length, compileMs: Math.round(compileMs * 10) / 10, inputKB: Math.round(md.length / 1024 * 10) / 10 });
}

// 端到端：小红书 3:4 出图（含浏览器），只跑 10 页避免 CI 太慢
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tf-bench-'));
try {
  const mdFile = path.join(tmp, 'bench.md');
  fs.writeFileSync(mdFile, synth(10));
  const t1 = now();
  execFileSync(process.execPath, [path.join(ROOT, 'dist/cli.js'), 'render', mdFile, '--platform', 'xhs', '-o', path.join(tmp, 'out')], { cwd: ROOT, stdio: 'ignore' });
  const renderMs = now() - t1;
  const pngs = fs.readdirSync(path.join(tmp, 'out')).filter((f) => f.endsWith('.png'));
  const bytes = pngs.reduce((a, f) => a + fs.statSync(path.join(tmp, 'out', f)).size, 0);
  results.push({ case: 'render-10p-xhs', pages: pngs.length, renderMs: Math.round(renderMs), totalKB: Math.round(bytes / 1024) });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const report = { generatedAt: new Date().toISOString(), node: process.version, platform: process.platform, cases: results };
const text = JSON.stringify(report, null, 2);
if (outFile) { fs.writeFileSync(outFile, text); console.log(`性能基线已写入 ${outFile}`); }
else console.log(text);
