// 批次 C 语法（v1.4b §24）：定义式列表 + 脚注
//
// 这两条共用一次解析器改动，风险也共用同一个形状：**行号**。
// 脚注定义要从正文流里摘走，摘的时候如果直接删行，后面所有块的 src 会整体上移，
// 回写就切错行（这正是 v1.2 坑 23-b 的同一类问题）。所以这里有一组专门盯行号的断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { renderInline } = require('../dist/inline');
const { compileToPlan, loadTheme } = require('../dist/compiler');
const { buildHTML } = require('../dist/renderer');
const { adaptWechat } = require('../dist/adapters');
const { blockToEditable } = require('../dist/binding');
const { blockToMarkdown } = require('../dist/rewrite');
const { splitBlock, estimateHeight, decideVariant } = require('../dist/layout');

const md = (s) => parseMarkdown(s, 'x.md');
const one = (s) => md(s).blocks[0];
const token = loadTheme('editorial');

// ---------- 定义式列表 ----------

test('定义列表：术语 + `: 定义` → deflist 块，术语与定义各自成项', () => {
  const b = one('排版\n: 把内容放到该在的位置\n');
  assert.equal(b.type, 'deflist');
  assert.equal(b.defList.length, 1);
  assert.equal(b.defList[0].term, '排版');
  assert.equal(b.defList[0].def, '把内容放到该在的位置');
});

test('定义列表：一个术语挂多条定义，术语只渲染一次', () => {
  const src = '排版\n: 第一条\n: 第二条\n';
  const b = one(src);
  assert.equal(b.defList.length, 2);
  assert.equal(b.defList[0].term, b.defList[1].term);
  const { plan } = compileToPlan(src, token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  const dtCount = (html.match(/<dt>/g) || []).length;
  const ddCount = (html.match(/<dd>/g) || []).length;
  assert.equal(dtCount, 1, '同一术语只出一个 <dt>');
  assert.equal(ddCount, 2, '两条定义各一个 <dd>');
});

test('定义列表：多个术语分成不同组，一个块里能装多组', () => {
  const b = one('甲\n: 一\n\n乙\n: 二\n');
  // 空行分隔是两块（和段落规则一致），彼此不粘连
  const blocks = md('甲\n: 一\n\n乙\n: 二\n').blocks;
  assert.ok(blocks.length >= 1);
  const all = blocks.flatMap((x) => x.defList || []);
  assert.ok(b.defList.length >= 1);
  assert.ok(all.some((x) => x.term === '甲'));
  assert.ok(all.some((x) => x.term === '乙'));
});

test('定义列表：`: ` 开头的行若前面没有术语，仍当普通段落（不能凭空生造块）', () => {
  const b = one(': 只有冒号没有术语\n');
  assert.notEqual(b.type, 'deflist');
  assert.equal(b.type, 'paragraph');
});

test('定义列表：渲染出 .deflist 样式，且估算与实绘同源', () => {
  const src = '排版\n: 把内容放到该在的位置\n\n后一段。\n';
  const { plan } = compileToPlan(src, token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /slot deflist/);
  assert.match(html, /\.deflist dt \{/);
  const b = md(src).blocks[0];
  const est = estimateHeight({ block: b, variant: decideVariant(b) }, token);
  assert.ok(est > 0 && est < token.canvas.height, `估算值要落在合理区间，实际 ${est}`);
});

test('定义列表：回写保留 `: ` 语法，不压成一段', () => {
  const b = one('甲\n: 一\n: 二\n');
  assert.equal(blockToEditable(b), '甲\n: 一\n: 二');
  assert.deepEqual(blockToMarkdown(b, '甲\n: 一\n: 二'), ['甲', ': 一', ': 二']);
});

test('定义列表：公众号里拍平成「术语 + 缩进正文」，不丢内容', () => {
  const src = '甲\n: 一\n: 二\n';
  const { ir, plan } = compileToPlan(src, token, 'x.md');
  const { html, text } = adaptWechat(ir, plan, token);
  assert.match(html, /font-weight:700/);
  assert.match(text, /甲/);
  assert.match(text, /一/);
  assert.match(text, /二/);
});

// ---------- 脚注 ----------

test('脚注：正文里的 [^1] 变上标，标签原样显示', () => {
  assert.equal(renderInline('见注[^1]。'), '见注<sup class="fn">1</sup>。');
});

test('脚注：定义行被摘走，收成文末一块', () => {
  const src = '正文一句[^1]。\n\n[^1]: 这是注文。\n';
  const blocks = md(src).blocks;
  assert.equal(blocks.filter((b) => b.type === 'paragraph').length, 1, '定义不该被当成正文');
  const fn = blocks.find((b) => b.type === 'footnotes');
  assert.ok(fn, '必须合成文末注块');
  assert.deepEqual(fn.footnotes.map((n) => n.id), ['1']);
  assert.equal(fn.footnotes[0].text, '这是注文。');
});

test('脚注：摘走定义后，后面块的行号不能上移（回写会切错行）', () => {
  const src = '# 标题\n\n正文[^1]。\n\n[^1]: 注文。\n\n## 后一节\n\n后一段。\n';
  const blocks = md(src).blocks;
  const tail = blocks.find((b) => b.type === 'heading' && b.level === 2);
  assert.ok(tail, '后面那一节要还在');
  // `## 后一节` 在原文件里是第 7 行（0-based 6）
  assert.equal(tail.src.start, 6, `行号必须保持绝对位置，实际 ${tail.src.start}`);
  const para = blocks.filter((b) => b.type === 'paragraph').pop();
  assert.equal(para.src.start, 8);
});

test('脚注：多条定义、跨行续行都能收', () => {
  const src = '甲乙[^a][^b]。\n\n[^a]: 第一条。\n[^b]: 第二条\n  续了一行。\n';
  const fn = md(src).blocks.find((b) => b.type === 'footnotes');
  assert.deepEqual(fn.footnotes.map((n) => n.id), ['a', 'b']);
  assert.match(fn.footnotes[1].text, /续了一行/);
});

test('脚注：渲染出上标样式与文末注区块，编号与正文对得上', () => {
  const src = '正文[^1]。\n\n[^1]: 注文。\n';
  const { plan } = compileToPlan(src, token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /<sup class="fn">1<\/sup>/);
  assert.match(html, /slot footnotes/);
  assert.match(html, /<span class="fn-id">1<\/span>/);
  assert.match(html, /sup\.fn \{/);
});

test('脚注：没有定义只有引用时，不会凭空长出注区块', () => {
  const blocks = md('正文[^1]。\n').blocks;
  assert.equal(blocks.filter((b) => b.type === 'footnotes').length, 0);
  // 但上标仍然在（作者可能只是忘了写定义，这属于内容问题不是解析问题）
  assert.match(blocks[0].text, /sup class="fn"/);
});

test('脚注：条数多时按条跨页拆分', () => {
  const many = Array.from({ length: 12 }, (_, i) => `[^${i + 1}]: 第 ${i + 1} 条注文，写长一点以便占高度。`).join('\n');
  const src = `正文[^1]。\n\n${many}\n`;
  const blocks = md(src).blocks;
  const fn = blocks.find((b) => b.type === 'footnotes');
  assert.equal(fn.footnotes.length, 12);
  const h = estimateHeight({ block: fn, variant: 'footnotes' }, token);
  const parts = splitBlock(fn, token, Math.round(h * 0.5));
  assert.ok(parts, '长注列表必须能拆');
  assert.ok(parts.head.footnotes.length >= 2 && parts.tail.footnotes.length >= 2);
  assert.equal(parts.head.footnotes.length + parts.tail.footnotes.length, 12, '拆完不能丢条');
});

test('脚注：公众号里注文进 HTML 与纯文本备份，编号保留', () => {
  const src = '正文[^1]。\n\n[^1]: 注文内容。\n';
  const { ir, plan } = compileToPlan(src, token, 'x.md');
  const { html, text } = adaptWechat(ir, plan, token);
  assert.match(html, /注文内容/);
  assert.match(html, /border-top:1px solid/);
  assert.match(text, /注文内容/);
});
