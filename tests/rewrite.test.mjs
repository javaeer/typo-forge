// 回写保真（v1.4b §26.3）：token 级 diff 的 8 项验收
//
// 每一条都对应施工图里明写的一个用例，判据统一是：
// **用户没碰过的字符，一个都不能变**。特别是行内标记 —— 改一个字丢掉加粗，
// 是那种"当时看不出来、下次打开才发现"的损失。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { rewriteBlock, blockToMarkdown } = require('../dist/rewrite');
const { patchBlock, blockToEditable } = require('../dist/binding');
const { __internals } = require('../dist/rewrite');

const one = (s) => parseMarkdown(s, 'x.md').blocks[0];
const rw = (src, text) => rewriteBlock(src, one(src), text);

test('① 段落含粗体，改末字 → ** 原样保留', () => {
  const src = '这一段有 **加粗** 的文字。\n';
  const r = rw(src, '这一段有 加粗 的文字吧。');
  assert.equal(r.markdown, '这一段有 **加粗** 的文字吧。\n');
  assert.equal(r.rewritten, false);
});

test('② 段落含链接，改链接文字 → url 一个字符不动', () => {
  const src = '看这个 [旧文字](https://x.com/a?b=1) 就行。\n';
  const r = rw(src, '看这个 新文字 就行。');
  assert.equal(r.markdown, '看这个 [新文字](https://x.com/a?b=1) 就行。\n');
  assert.equal(r.rewritten, false);
});

test('③ 段落含行内码，改码外文字 → 反引号保留', () => {
  const src = '运行 `pnpm test` 之后再说。\n';
  // 编辑器里看到的是纯文本（反引号被剥），用户改的是码外那个字
  const r = rw(src, '运行 pnpm test 之后再看。');
  assert.equal(r.markdown, '运行 `pnpm test` 之后再看。\n');
  assert.equal(r.rewritten, false);
});

test('④ 列表项含粗体，改文字 → 列表符号与缩进都在', () => {
  const src = '- 一级\n  - **二级**甲\n- 乙\n';
  const r = rw('- 一级\n  - **二级**甲\n- 乙\n', '一级\n  二级甲改\n乙');
  assert.equal(r.markdown, '- 一级\n  - **二级**甲改\n- 乙\n');
  assert.equal(r.rewritten, false);
  assert.equal(src.split('\n').length, r.markdown.split('\n').length, '行数不能变');
});

test('⑤ 表格单元格含链接，改单元格 → 竖线不乱、链接不丢', () => {
  const src = '| 指标 | 值 |\n| --- | --- |\n| [留存](https://a.b) | 87% |\n';
  const r = rw(src, '指标 | 值\n留存 | 88%');
  assert.equal(r.rewritten, false, '这是单元格内的文本改动，不该整表重写');
  // 链接的 url 必须原样保留（整表重写会把它洗成纯文字）
  assert.match(r.markdown, /\[留存\]\(https:\/\/a\.b\)/);
  assert.match(r.markdown, /88%/);
  assert.ok(!r.markdown.includes('87%'));
  // 重排后每行显示宽度一致（等宽字体下竖线才是齐的）
  const dw = (t) => [...t].reduce((n, ch) => n + (/[\u2e80-\ua4cf\uff00-\uff60]/.test(ch) ? 2 : 1), 0);
  const widths = r.markdown.trim().split('\n').map(dw);
  assert.equal(new Set(widths).size, 1, `各行宽度必须一致：${widths.join(', ')}`);
});

test('⑥ 引用内改字 → > 前缀保留，不把内容搬出引用', () => {
  const src = '> 一句 **引用** 的话。\n';
  const r = rw(src, '一句 引用 的话呀。');
  assert.equal(r.markdown, '> 一句 **引用** 的话呀。\n');
  assert.equal(r.rewritten, false);
});

test('⑦ 跨标记改动 → 整段重写并给出 rewritten 标志与原因', () => {
  const src = '字段有 **加粗** 和 [链接](https://x.com)。\n';
  // 把整句改成完全不同的内容：改动横跨粗体与链接两个标记
  const r = rw(src, '完全换掉的一句话。');
  assert.equal(r.rewritten, true, '跨标记必须走重写');
  assert.ok(r.warning && r.warning.length > 6, '必须给出可读的原因，不能静默');
  // 重写结果仍然是合法 Markdown
  assert.doesNotThrow(() => parseMarkdown(r.markdown, 'x.md'));
});

test('⑧ 改完的 md 再解析：结构与文字都对，且再 check 零告警', () => {
  const { compileToPlan, loadTheme } = require('../dist/compiler');
  const src = '# 标题\n\n这段有 **粗** 和 `code`。\n\n- 甲\n- 乙\n';
  const block = parseMarkdown(src, 'x.md').blocks[1];
  const r = rewriteBlock(src, block, '这段有 粗 和 code 了。');
  const again = parseMarkdown(r.markdown, 'x.md');
  assert.equal(again.blocks.length, 3);
  assert.match(again.blocks[1].text, /<strong>粗<\/strong>/);
  assert.match(again.blocks[1].text, /<code class="inline">code<\/code>/);
  // 渲染一遍不抛错
  assert.doesNotThrow(() => compileToPlan(r.markdown, loadTheme('editorial'), 'x.md'));
});

// ---------- 边界：这些不是"用例"，是不许出错的地方 ----------

test('没改内容（只是编辑器与源码的空白表示不同）→ 一个字节都不动', () => {
  const src = '> 甲\n>\n> 乙\n';
  const r = rw(src, '甲\n乙');
  assert.equal(r.markdown, src, '空白差异不该触发重写');
  assert.equal(r.rewritten, false);
});

test('增删列表项属于结构编辑 → 重写，并说清楚', () => {
  const src = '- 甲\n- 乙\n';
  const r = rw(src, '甲\n乙\n丙');
  assert.equal(r.rewritten, true);
  assert.match(r.warning, /行|标记/);
  assert.equal(parseMarkdown(r.markdown, 'x.md').blocks[0].listTree.length, 3);
});

test('代码块按原文替换，不把里面的星号当语法', () => {
  const src = '```js\nconst a = 1;\n```\n';
  const r = rw(src, 'const a = 2; // **不是粗体**');
  assert.equal(r.markdown, '```js\nconst a = 2; // **不是粗体**\n```\n');
  assert.equal(r.rewritten, false);
});

test('patchBlock 走保真路径：改一个字，格式不再被洗掉', () => {
  const src = '这一段有**加粗**和[链接](https://x.com)，还有个`code`。\n';
  const b = one(src);
  // 只改最后一个字（句号 → 吧。）：这才是"改一个错字"的真实场景
  const out = patchBlock(src, b, '这一段有加粗和链接，还有个code吧。');
  assert.match(out, /\*\*加粗\*\*/, '加粗必须还在');
  assert.match(out, /\[链接\]\(https:\/\/x\.com\)/, '链接必须还在');
  assert.match(out, /`code`/, '行内码必须还在');
  assert.ok(out.includes('code`吧。'), '改动要生效');
});

test('token 切分：语法字符归 M，正文归 T', () => {
  const toks = __internals.tokenizeLine('- **甲**和[乙](u)与`丙`');
  const plain = __internals.plainOf(toks);
  assert.equal(plain, '甲和乙与丙');
  const marks = toks.filter((t) => t.kind === 'M').map((t) => t.s).join('');
  assert.ok(marks.includes('**'));
  assert.ok(marks.includes('[)'.slice(0, 1)));
  assert.ok(marks.includes('`'));
});

test('插入点落在标记边界上，归后一个 token（不吞字）', () => {
  const edited = __internals.editLine('这句 ==重要== 别删。', '这句 重要 别删。', '这句 很重要 别删。');
  assert.equal(edited, '这句 ==很重要== 别删。');
});

test('blockToMarkdown 仍然是可用的整块序列化（容器与结构化块兜底）', () => {
  const b = one('# 标题\n');
  assert.deepEqual(blockToMarkdown(b, '新标题'), ['# 新标题']);
  const q = one('> 甲\n>\n> 乙\n');
  assert.deepEqual(blockToMarkdown(q, '甲\n\n乙'), ['> 甲', '>', '> 乙']);
});
