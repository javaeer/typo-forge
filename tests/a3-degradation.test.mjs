// A3 降级策略回归测试（v2.3.0）
// 覆盖：代码块分页+续页标记 / 宽表可读性诊断
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadTheme } = require(path.join(root, 'dist/compiler.js'));
const { parseMarkdown } = require(path.join(root, 'dist/parser.js'));
const { annotateAll } = require(path.join(root, 'dist/annotator.js'));
const layout = require(path.join(root, 'dist/layout.js'));
const { buildHTML } = require(path.join(root, 'dist/renderer/html.js'));
const token = loadTheme('editorial');

// A3-1 代码块按行分页
test('A3-1 超长代码块按行拆分，不重不漏、保留缩进', () => {
  const lines = Array.from({ length: 120 }, (_, i) => `  const x${i} = ${i};`).join('\n');
  const b = { type: 'code', text: lines, lang: 'js' };
  const parts = layout.splitBlock(b, token, 500);
  assert.ok(parts, '应能拆开');
  assert.ok(parts.tail.codeContinued, '续块标记');
  const rebuilt = parts.head.text + '\n' + parts.tail.text;
  assert.equal(rebuilt, lines, '代码行不重不漏');
  assert.ok(parts.head.text.includes('  const x0'), '缩进保留');
});

test('A3-1 超高代码块能被 buildPlan 安全分页，不抛错', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line_${i} = ${'x'.repeat(40)}`).join('\n');
  const src = '# 标题\n\n```\n' + lines + '\n```';
  const plan = layout.buildPlan(annotateAll(parseMarkdown(src, 'x.md').blocks), token);
  assert.ok(plan.pages.length >= 2, '拆成多页');
  const code = plan.pages.flat().filter((s) => s.block.type === 'code');
  assert.ok(code.length >= 2, '代码块被拆成多块');
  assert.ok(code.slice(1).every((s) => s.block.codeContinued), '续块都带标记');
  // 渲染层输出"代码续"（任一含续块的页即可）
  const anyHtml = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');
  assert.match(anyHtml, /代码续/);
});

// A3-2 宽表诊断
test('A3-2 12 列宽表触发过宽诊断', () => {
  const head = Array.from({ length: 12 }, (_, i) => `列${i}`);
  const rows = [Array.from({ length: 12 }, (_, i) => `值${i}`)];
  const d = layout.wideTableDiagnosis({ head, rows }, token);
  assert.equal(d.columns, 12);
  assert.equal(d.tooWide, true);
  assert.match(d.suggestion, /分栏续表|横向画幅/);
});

test('A3-2 窄表不触发诊断', () => {
  const d = layout.wideTableDiagnosis({ head: ['名', '值'], rows: [['甲', '1']] }, token);
  assert.equal(d.tooWide, false);
});
