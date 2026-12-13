// 引用内子块（施工图 §23）—— v1.2 改动最大的一块，也是最容易静默改坏文件的一块
//
// 这组用例的核心不是"能不能渲染"，而是三件事：
//   1. 纯文本引用必须一个字节都不变（老基线守线）
//   2. 子块的行号必须是**原文件绝对行号**（否则回写切错行，静默改坏用户文件）
//   3. 回写要把 `> ` 前缀补回去（否则改一个字就把表格搬出引用）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseMarkdown } = require(path.join(ROOT, 'dist/parser.js'));
const { patchBlock, editableBlocks, blockToEditable } = require(path.join(ROOT, 'dist/binding.js'));
const { buildPlan, splitBlock, estimateHeight, decideVariant } = require(path.join(ROOT, 'dist/layout.js'));
const { loadTheme } = require(path.join(ROOT, 'dist/compiler.js'));
const { buildHTML } = require(path.join(ROOT, 'dist/renderer.js'));

const T = loadTheme('editorial');
const md = (ls) => ls.join('\n');

test('引用内的表格：变成子块，行号是原文件绝对行号（坑 23-b）', () => {
  const src = md([
    '# 标题',            // 0
    '',                  // 1
    '> 说明一句',        // 2
    '>',                 // 3
    '> | 甲 | 乙 |',     // 4
    '> | --- | --- |',   // 5
    '> | 1 | 2 |',       // 6
    '',                  // 7
    '尾段',              // 8
  ]);
  const ir = parseMarkdown(src);
  const q = ir.blocks[1];
  assert.equal(q.type, 'quote');
  assert.ok(q.children?.length === 2, '段落 + 表格两个子块');
  const [para, table] = q.children;
  assert.equal(para.type, 'paragraph');
  assert.equal(table.type, 'table');
  // 关键断言：子块 src 必须指向原文件里"带 > 的那几行"，不是剥前缀后的相对行号
  assert.deepEqual(para.src, { start: 2, end: 2 });
  assert.deepEqual(table.src, { start: 4, end: 6 });
  // 剥前缀后的行里必须已经没有 `>`，否则表格识别会失败
  assert.equal(table.table.head[0], '甲');
});

test('回写引用内的段落：只改那一行，前缀不丢', () => {
  const src = md(['# T', '', '> 第一句', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |', '', '尾段']);
  const ir = parseMarkdown(src);
  const para = ir.blocks[1].children[0];
  const out = patchBlock(src, para, '改过的句子');
  const lines = out.split('\n');
  assert.equal(lines[2], '> 改过的句子', '前缀必须补回去');
  // 其余行逐字节不变
  const before = src.split('\n');
  assert.equal(lines.length, before.length);
  for (const i of [0, 1, 3, 4, 5, 6, 7, 8]) assert.equal(lines[i], before[i], `第 ${i} 行被误改`);
});

test('回写引用内的表格：表格还在引用里，不会变成裸表格', () => {
  const src = md(['# T', '', '> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |']);
  const ir = parseMarkdown(src);
  const table = ir.blocks[1].children[1];
  const edited = { ...table, table: { ...table.table, rows: [['9', '2']] } };
  const out = patchBlock(src, edited, '');
  for (const l of out.split('\n')) {
    if (/^\s*\|/.test(l)) assert.ok(l.startsWith('> '), `表格行丢了引用前缀：${l}`);
  }
  // 重新解析仍然是"引用里的表格"
  const again = parseMarkdown(out);
  assert.equal(again.blocks[1].type, 'quote');
  assert.equal(again.blocks[1].children[1].type, 'table');
});

test('容器块不能整块改写：宁可报错，也不把子块压成一段文字', () => {
  const src = md(['> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |']);
  const ir = parseMarkdown(src);
  assert.throws(() => patchBlock(src, ir.blocks[0], '整段替换'), /子块/);
});

test('纯文本引用不产 children —— 老基线一个字节都不变', () => {
  const src = md(['> 纯文本引用一句', '> 接一句续行', '', '> 第二段引用']);
  const ir = parseMarkdown(src);
  for (const b of ir.blocks) {
    assert.equal(b.type, 'quote');
    assert.equal(b.children, undefined, '纯文本引用不许走新路径');
    assert.ok(b.text.length > 0, '文本必须还在');
  }
});

test('嵌套引用：每层都是 children，不再压平成两段（§23.4）', () => {
  const src = md(['> 外层', '> > 中层', '> > > 内层']);
  const ir = parseMarkdown(src);
  const q = ir.blocks[0];
  assert.equal(q.type, 'quote');
  assert.ok(q.children?.length, '外层应含子块');
  assert.equal(q.children[0].type, 'paragraph');
  assert.equal(q.children[0].text.replace(/<[^>]+>/g, ''), '外层');
  const mid = q.children[1];
  assert.equal(mid.type, 'quote');
  assert.ok(mid.children?.length, '中层也应含子块');
  assert.equal(mid.children[1].type, 'quote');
});

test('嵌套超过 6 层：降级成纯文本并告警，不炸栈（坑 23-a）', () => {
  const deep = Array.from({ length: 9 }, (_, i) => `${'> '.repeat(i + 1)}第${i + 1}层`).join('\n');
  const warnings = [];
  const orig = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  try {
    const ir = parseMarkdown(deep);
    assert.equal(ir.blocks[0].type, 'quote');
    // 走到上限之后必须退化成 text，且内容不能丢
    const last = (function deepest(b) {
      let cur = b;
      while (cur.children?.length) cur = cur.children[cur.children.length - 1];
      return cur;
    })(ir.blocks[0]);
    assert.ok(last.text.length > 0 || last.children, '最深处的文字不能凭空消失');
  } finally {
    console.warn = orig;
  }
  assert.ok(warnings.some((w) => w.includes('嵌套')), '超深度必须有告警，不许静默');
});

test('估高递归：含表格的引用比等长纯文本更高，且能参与分页', () => {
  const src = md(['> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |', '> | 3 | 4 |']);
  const ir = parseMarkdown(src);
  const q = ir.blocks[0];
  const h = estimateHeight({ block: q, variant: decideVariant(q) }, T);
  assert.ok(h > 120, `引用容器高度应包含子块，实际 ${h}`);
  const plan = buildPlan([q], T);
  assert.equal(plan.pages.length, 1);
  assert.equal(plan.slots[0].variant, 'quote-nest');
});

test('引用可跨页拆分：切点在子块边界，两边都不为空（坑 23-c）', () => {
  const src = md(['> 开头一句。', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |', '>', '> 中间一段。', '>', '> 结尾一段。']);
  const q = parseMarkdown(src).blocks[0];
  assert.equal(q.children.length, 4, '段落 + 表格 + 段落 + 段落');
  const parts = splitBlock(q, T, 400);
  assert.ok(parts, '空间不够时应当能拆开，而不是整块推到下一页');
  assert.ok(parts.head.children.length >= 2 && parts.tail.children.length >= 1);
  assert.equal(parts.head.children.length + parts.tail.children.length, q.children.length, '拆分不能丢子块');
  // 切点必须落在块边界：head 的最后一个子块是完整的一块（不是半张表）
  assert.equal(parts.head.children[parts.head.children.length - 1].type, 'table');
  assert.ok(parts.head.children[parts.head.children.length - 1].table.rows.length === 1);
});

test('渲染：引用里的表格出真 table，且带上容器样式', () => {
  const src = md(['> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |']);
  const ir = parseMarkdown(src);
  const plan = buildPlan(ir.blocks, T);
  const html = buildHTML(plan.pages[0], T, 1, 1, 1);
  assert.match(html, /class="slot quote-nest"/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /<table>/, '引用里的表格必须出真 table');
  // 按需注入：容器样式只在出现时才有
  assert.match(html, /\.quote-nest blockquote/);
});

test('没有引用的文档不许多出容器样式（默认路径零增量）', () => {
  const plan = buildPlan(parseMarkdown('# 标题\n\n正文一段。').blocks, T);
  const html = buildHTML(plan.pages[0], T, 1, 1, 1);
  assert.ok(!html.includes('quote-nest'), '不出现就不许注入');
});

test('可编辑列表：容器不列出，子块列出并标出层级', () => {
  const src = md(['> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |', '', '尾段']);
  const ir = parseMarkdown(src);
  const list = editableBlocks(ir.blocks);
  const types = list.map((x) => x.type);
  assert.ok(!types.includes('quote'), '容器块不该出现在可编辑列表里');
  assert.equal(list.filter((x) => x.depth === 1).length, 2, '两个子块要能编辑');
  assert.ok(list.some((x) => x.type === 'table' && x.depth === 1));
});

test('公众号纯文本备份不丢引用内容（静默丢内容是禁止项）', () => {
  const { adaptWechat, adaptX } = require(path.join(ROOT, 'dist/adapters.js'));
  const src = md(['> 说明', '>', '> | 甲 | 乙 |', '> | --- | --- |', '> | 1 | 2 |']);
  const ir = parseMarkdown(src);
  const plan = buildPlan(ir.blocks, T);
  const { html, text } = adaptWechat(ir, plan, T);
  assert.ok(text.includes('说明'), '引用段落丢了');
  assert.ok(text.includes('甲'), '引用里的表格丢了');
  assert.match(html, /<blockquote/);
  assert.match(html, /<table/);
  // 推文串同理
  const tweets = adaptX(ir);
  assert.ok(tweets.map((t) => t.text).join('').includes('甲'));
});
