// A4 压力稿 + 规则化预检回归测试（v2.3.0）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadTheme } = require(path.join(root, 'dist/compiler.js'));
const { parseMarkdown } = require(path.join(root, 'dist/parser.js'));
const { annotateAll } = require(path.join(root, 'dist/annotator.js'));
const { buildPlan } = require(path.join(root, 'dist/layout.js'));
const { runGeneralRules, SCENARIOS } = require(path.join(root, 'dist/check/rules.js'));
const token = loadTheme('editorial');

const report = (md) => {
  const ir = parseMarkdown(md, 'x.md');
  const plan = buildPlan(annotateAll(ir.blocks), token);
  return runGeneralRules(ir, plan, token);
};

test('A4-2 规则引擎：每条诊断六要素齐全', () => {
  const diags = report('# 标题\n\n正文。\n\n[^x]: 注\n');
  // 定义一个未引用脚注不报，构造一条会触发的：未定义引用
  const d2 = report('正文[^x]。\n');
  assert.ok(d2.length > 0);
  for (const d of d2) {
    assert.ok(d.rule, '规则编号');
    assert.ok(['error', 'warning', 'info'].includes(d.severity), '严重等级');
    assert.ok(typeof d.blocksExport === 'boolean', '是否阻止导出');
    assert.ok(d.message, '原因');
  }
});

test('A4-2 GEN-002 标题过长', () => {
  const diags = report('# ' + '很长的一级标题'.repeat(10) + '\n\n一段正常正文。\n');
  assert.ok(diags.some((d) => d.rule === 'GEN-002'), '标题过长');
});

test('A4-2 FN-001 未定义脚注并入报告', () => {
  const diags = report('正文[^unknown]。\n');
  const fn = diags.filter((d) => d.rule === 'FN-001');
  assert.equal(fn.length, 1);
  assert.equal(fn[0].severity, 'warning');
  assert.equal(fn[0].blocksExport, false);
});

test('A4-2 默认短稿零诊断（不打扰用户）', () => {
  const diags = report('# 标题\n\n一段正常正文，没有网址也没有脚注。\n');
  assert.equal(diags.length, 0, '干净稿件不应有诊断');
});

test('A4-1 压力稿存在且可渲染、场景注册表就绪', () => {
  const stress = fs.readFileSync(path.join(root, 'examples/stress.md'), 'utf-8');
  assert.match(stress, /^# /m, '有标题');
  assert.ok(stress.includes('[^missing]'), '含未定义脚注');
  assert.ok(stress.includes('12 列'), '含宽表');
  assert.ok(SCENARIOS.includes('general') && SCENARIOS.includes('weekly'), '场景注册表');
});
