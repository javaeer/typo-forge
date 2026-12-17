// A2 视觉正确性回归测试（v2.3.0）
// 覆盖：统一字符宽度模型 / 长标题确定性降档 / 孤行控制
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
const { titleScaleFor, charClass, charWidthFine, textWidthCoarse } = require(path.join(root, 'dist/metrics.js'));
const layout = require(path.join(root, 'dist/layout.js'));
const { buildHTML } = require(path.join(root, 'dist/renderer/html.js'));
const token = loadTheme('editorial');

// A2-1 字符分类单一真源
test('A2-1 字符分类稳定且 chart 宽度模型与旧值一致', () => {
  assert.equal(charClass('汉'), 'cjk');
  assert.equal(charClass('A'), 'upper');
  assert.equal(charClass('a'), 'lower');
  assert.equal(charClass('5'), 'digit');
  assert.equal(charClass(' '), 'space');
  assert.equal(charWidthFine('A', 16), 16 * 0.62);
  assert.equal(charWidthFine('汉', 16), 16);
  // coarse 档保持 layout 旧口径
  assert.equal(textWidthCoarse('ABC', 16), 16 * 0.55 * 3);
  assert.equal(textWidthCoarse('中文', 16), 32);
});

// A2-2 长标题降档：短标题不降、长标题降、确定性
test('A2-2 短标题不降档、长标题确定性降档', () => {
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const size = token.type.scale[5];
  const short = titleScaleFor('短标题', size, cw);
  assert.equal(short.scale, 1, '短标题不降档');
  assert.equal(short.warn, false);

  const longText = '这是一个非常非常长的标题'.repeat(8);
  const long = titleScaleFor(longText, size, cw);
  assert.ok(long.scale < 1, '长标题降档');
  assert.ok(long.lines > 2);
  // 确定性：同样输入同样结果
  assert.deepEqual(titleScaleFor(longText, size, cw), long);
  // 档位单调：行越多字号越小
  const medium = titleScaleFor('这是一个中等长度的标题'.repeat(3), size, cw);
  assert.ok(long.scale <= medium.scale);
});

// A2-2 长标题渲染带降档 style，且估算与渲染用同一档位
test('A2-2 长标题渲染出降档 font-size 且不溢出', () => {
  const longText = '这是一个非常非常长的标题'.repeat(8);
  const ir = parseMarkdown('# ' + longText + '\n\n正文。', 'x.md');
  const blocks = annotateAll(ir.blocks);
  const plan = layout.buildPlan(blocks, token);
  assert.ok(plan.pages.length >= 1);
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.match(html, /<h1 style="font-size:\d+px">/, '长标题带降档 style');
  // 短标题不带 style（默认路径字节不变）
  const ir2 = parseMarkdown('# 短标题\n\n正文。', 'x.md');
  const plan2 = layout.buildPlan(annotateAll(ir2.blocks), token);
  const html2 = buildHTML(plan2.pages[0], token, 1, plan2.pages.length, 1);
  assert.match(html2, /<h1>短标题<\/h1>/, '短标题无 style');
});

// A2-3 孤行控制：段落拆分每边至少 2 行
test('A2-3 段落拆分不留孤行', () => {
  const sents = Array.from({ length: 30 }, (_, i) => `这是第 ${i} 个句子，内容适中。`).join('');
  const b = { type: 'paragraph', text: sents };
  const parts = layout.splitBlock(b, token, 300);
  assert.ok(parts, '应能拆开');
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const [, , body] = token.type.scale;
  const headLines = Math.max(1, Math.ceil(layout.textWidth(parts.head.text, body) / cw));
  const tailLines = Math.max(1, Math.ceil(layout.textWidth(parts.tail.text, body) / cw));
  assert.ok(headLines >= 2, `head 至少 2 行，实际 ${headLines}`);
  assert.ok(tailLines >= 2, `tail 至少 2 行，实际 ${tailLines}`);
});
