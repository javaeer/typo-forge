// v2.6 场景模板专项：16 张清单与文件严格一致、4 组分组、配套主题合法、逐个可 check 可渲染
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TEMPLATES, TEMPLATE_GROUPS, readTemplate, defaultTemplate } from '../dist/templates.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { parseMarkdown } from '../dist/parser.js';
import { validateTheme } from '../dist/ecosystem.js';

const ROOT = process.cwd();

test('T1 场景模板共 16 张，分 4 组，每组非空、id/name/file 唯一', () => {
  assert.equal(TEMPLATES.length, 16);
  assert.deepEqual([...TEMPLATE_GROUPS], ['工作汇报', '知识内容', '营销展示', '生活手账']);
  const ids = new Set(), files = new Set(), names = new Set();
  for (const t of TEMPLATES) {
    assert.ok(TEMPLATE_GROUPS.includes(t.group), `${t.id} 分组非法：${t.group}`);
    assert.ok(t.id && t.name && t.hint && t.theme && t.file, `${t.id} 元数据缺项`);
    assert.ok(!ids.has(t.id), `重复 id ${t.id}`);
    assert.ok(!files.has(t.file), `重复文件 ${t.file}`);
    assert.ok(!names.has(t.name), `重复名称 ${t.name}`);
    ids.add(t.id); files.add(t.file); names.add(t.name);
    assert.ok(TEMPLATE_GROUPS.every((g) => TEMPLATES.some((t) => t.group === g)), '每组都要有模板');
  }
  assert.equal(defaultTemplate(), 'weekly');
});

test('T2 清单里的每张模板文件都存在、可读，且与 readTemplate 一致', () => {
  for (const t of TEMPLATES) {
    const file = path.join(ROOT, 'templates', t.file);
    assert.ok(fs.existsSync(file), `模板文件缺失：${t.file}`);
    const { tpl, text } = readTemplate(t.id);
    assert.equal(tpl.file, t.file);
    assert.equal(tpl.theme, t.theme);
    assert.ok(text.trim().length > 80, `${t.id} 内容过短`);
  }
  assert.throws(() => readTemplate('no-such-template'), /没有这个模板/);
});

test('T3 每张模板的配套主题合法，且模板可解析、可编译出至少 1 页', () => {
  const themes = new Set();
  for (const t of TEMPLATES) {
    const theme = loadTheme(t.theme);
    assert.deepEqual(validateTheme(theme), [], `主题 ${t.theme} 非法`);
    themes.add(t.theme);
    const { text } = readTemplate(t.id);
    const ir = parseMarkdown(text);
    assert.ok(ir.blocks.length > 0, `${t.id} 解析为空`);
    assert.ok(!(ir.diagnostics || []).some((d) => d.blocksExport), `${t.id} 有阻止导出的诊断`);
    const { plan } = compileToPlan(text, theme, t.file, { baseDir: path.join(ROOT, 'templates') });
    assert.ok(plan.pages.length >= 1, `${t.id} 未产出页面`);
  }
  assert.ok(themes.size >= 6, '模板应覆盖足够多的设计主题');
});
