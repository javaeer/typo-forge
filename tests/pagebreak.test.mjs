// 分页符 :::page
//
// 为什么不用 `---`：CommonMark 里它是 thematic break，紧跟段落行时还是 Setext 标题，
// 同一个符号已经两义。再占用它做分页，从别处粘来的文档会满篇硬分页。
// 所以分页必须显式 —— 这组用例同时守住"不劫持 `---`"和"分页符不破坏不变量"。

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseMarkdown } = require(path.join(ROOT, 'dist/parser.js'));
const { compileToPlan, loadTheme } = require(path.join(ROOT, 'dist/compiler.js'));
const { buildHTML } = require(path.join(ROOT, 'dist/renderer.js'));
const { patchBlock } = require(path.join(ROOT, 'dist/binding.js'));

const token = loadTheme('editorial');
const compile = (md) => compileToPlan(md, token, 'x.md').plan;
const types = (md) => parseMarkdown(md, 'x.md').blocks.map((b) => b.type);

test(':::page 解析成独立块，而不是段落', () => {
  assert.deepStrictEqual(types('甲\n\n:::page\n\n乙\n'), ['paragraph', 'page-break', 'paragraph']);
});

test('--- 仍然是水平线，没有被分页劫持', () => {
  // 独立一行：divider
  assert.deepStrictEqual(types('甲\n\n---\n\n乙\n'), ['paragraph', 'divider', 'paragraph']);
  // 紧跟段落行：Setext 二级标题（CommonMark 规则）
  assert.deepStrictEqual(types('标题\n---\n\n乙\n'), ['heading', 'paragraph']);
});

test('大小写与多余空格都认', () => {
  assert.deepStrictEqual(types('甲\n\n::: PAGE\n\n乙\n'), ['paragraph', 'page-break', 'paragraph']);
});

test('按其它指令块的肌肉记忆写收尾 ::: 也认', () => {
  const md = '甲\n\n:::page\n:::\n\n乙\n';
  assert.deepStrictEqual(types(md), ['paragraph', 'page-break', 'paragraph']);
  // 收尾行被吃掉，不能变成游离的空段落
  assert.equal(compile(md).pages.length, 2);
});

test('分页符让后面的内容另起一页', () => {
  const plan = compile('# 甲\n\n一段。\n\n:::page\n\n# 乙\n\n两段。\n');
  assert.equal(plan.pages.length, 2);
  assert.deepStrictEqual(plan.pages[0].map((s) => s.block.type), ['heading', 'paragraph']);
  assert.deepStrictEqual(plan.pages[1].map((s) => s.block.type), ['heading', 'paragraph']);
});

test('分页符自己不占页、不进渲染', () => {
  const plan = compile('甲\n\n:::page\n\n乙\n');
  const inPages = plan.pages.flat().filter((s) => s.block.type === 'page-break');
  assert.equal(inPages.length, 0, '分页符不该出现在任何一页里');
  // 但仍留在 slots 里：结构哈希与回写要靠它
  assert.equal(plan.slots.filter((s) => s.block.type === 'page-break').length, 1);
  assert.equal(plan.slots.find((s) => s.block.type === 'page-break').estimated, 0, '分页符高度必须是 0');
});

test('连续两个分页符只换一次，不产生空白页', () => {
  const plan = compile('甲\n\n:::page\n\n:::page\n\n乙\n');
  assert.equal(plan.pages.length, 2);
  for (const page of plan.pages) assert.ok(page.length > 0, '不允许出现空白页');
});

test('文末分页符不额外多一页', () => {
  const plan = compile('甲\n\n:::page\n');
  assert.equal(plan.pages.length, 1);
});

test('开头的分页符不产生空白首页', () => {
  const plan = compile(':::page\n\n甲\n');
  assert.equal(plan.pages.length, 1);
  assert.equal(plan.pages[0][0].block.type, 'paragraph');
});

test('分页符前后都不许溢出（no-overflow 仍然是硬约束）', () => {
  // 塞满接近一页的内容再分页：分页后每页都必须装得下
  const body = Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 段，写一点足够长的话让这一块占两行，用来逼近一页的高度。`).join('\n\n');
  const plan = compile(`# 甲\n\n${body}\n\n:::page\n\n# 乙\n\n${body}\n`);
  const usable = require(path.join(ROOT, 'dist/layout.js')).contentUsableHeight(token);
  for (const [i, page] of plan.pages.entries()) {
    const used = page.reduce((n, s) => n + s.estimated, 0);
    assert.ok(used <= usable, `第 ${i + 1} 页估算 ${used} 超过可用高度 ${usable}`);
  }
});

test('渲染时不出任何像素', () => {
  const plan = compile('甲\n\n:::page\n\n乙\n');
  // buildHTML 吃的是整页的 slot 数组
  const html = plan.pages.map((page, i) => buildHTML(page, token, i + 1, plan.pages.length, 1)).join('\n');
  assert.ok(!/:::page/.test(html), 'HTML 里漏出了分页符源码');
  assert.ok(!/class="[^"]*page-break/.test(html), 'HTML 里出现了分页符的壳子');
  // 页数要真的多一页，而不是"分页符被画成一条线"
  assert.equal(plan.pages.length, 2);
});

test('回写不吞分页符', () => {
  const md = '# 甲\n\n原文。\n\n:::page\n\n# 乙\n\n乙文。\n';
  const doc = parseMarkdown(md, 'x.md');
  const p = doc.blocks.find((b) => b.type === 'paragraph');
  const out = patchBlock(md, p, '改过的文字。');
  assert.ok(out.includes(':::page'), '编辑相邻块时把分页符弄丢了');
  assert.ok(out.startsWith('# 甲\n\n改过的文字。'), out);
});

test('块编辑「插」菜单里有分页', () => {
  const { MD_BLOCK_SNIPPETS } = require(path.join(ROOT, 'dist/blocks-edit.js'));
  const s = MD_BLOCK_SNIPPETS.find((x) => x.id === 'pagebreak');
  assert.ok(s, '片段库里缺分页符，Studio 的「插」菜单就没有它');
  assert.equal(s.text.trim(), ':::page');
});
