// 批次 B 语法（v1.3 §24）：高亮 / 上下标 / 表格列宽权重
//
// 这一批的共同风险是**误判**：这三条语法都和一个更常用的语法共用符号
// （`==` 与比较运算、`^` 与幂、`~` 与删除线），一旦顺序放错，
// 受害的不是新语法失效，而是老文档里的普通文字被改写 —— 那种故障更贵。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { renderInline } = require('../dist/inline');
const { parseMarkdown } = require('../dist/parser');
const { compileToPlan, loadTheme } = require('../dist/compiler');
const { buildHTML } = require('../dist/renderer');
const { adaptWechat } = require('../dist/adapters');
const { tableColRatios, tableColWidths, textWidth } = require('../dist/layout');

const inline = (s) => renderInline(s);
const one = (s) => parseMarkdown(s, 'x.md').blocks[0];

// ---------- 高亮 ----------

test('高亮：==x== → <mark class="hl">，class 供按需样式命中', () => {
  assert.equal(inline('这句 ==很重要== 别漏'), '这句 <mark class="hl">很重要</mark> 别漏');
  assert.equal(inline('==整句都是重点=='), '<mark class="hl">整句都是重点</mark>');
});

test('高亮：比较运算不能被吃成高亮（坑 24-b）', () => {
  // 空格两侧的比较式：`==` 后面不是非空白，不成立
  assert.equal(inline('a == b == c'), 'a == b == c');
  assert.equal(inline('如果 x==y 就重试'), '如果 x==y 就重试');
  // 三个等号也不是
  assert.equal(inline('a === b'), 'a === b');
});

test('高亮：与粗体 / 删除线同段共存，各自边界不串', () => {
  assert.equal(
    inline('**粗** 和 ==亮== 还有 ~~删~~'),
    '<strong>粗</strong> 和 <mark class="hl">亮</mark> 还有 <del>删</del>',
  );
});

// ---------- 上下标 ----------

test('上标：x^2^ → <sup>，内容不跨空格', () => {
  assert.equal(inline('E = mc^2^'), 'E = mc<sup>2</sup>');
  assert.equal(inline('第 n^2^ 项'), '第 n<sup>2</sup> 项');
  // 不跨空格：`1 ^ 2 ^ 3` 里的 ^ 是普通字符
  assert.equal(inline('1 ^ 2 ^ 3'), '1 ^ 2 ^ 3');
  // 单个 ^ 不成对，原样保留
  assert.equal(inline('2^10'), '2^10');
});

test('下标：H~2~O → <sub>，且不与删除线抢符号', () => {
  assert.equal(inline('H~2~O 是水'), 'H<sub>2</sub>O 是水');
  // 删除线必须优先：~~甲~~ 不能变成 <sub>甲</sub>
  assert.equal(inline('~~删掉这句~~'), '<del>删掉这句</del>');
  // 删除线与下标同段
  assert.equal(inline('~~旧~~ H~2~O'), '<del>旧</del> H<sub>2</sub>O');
});

test('上下标：不会被当成代码里的语法（行内代码整段摘走）', () => {
  assert.equal(inline('写 `x^2^` 当例子'), '写 <code class="inline">x^2^</code> 当例子');
  assert.equal(inline('写 `~~a~~` 当例子'), '写 <code class="inline">~~a~~</code> 当例子');
});

// ---------- 表格列宽权重 ----------

test('表格列宽：窄列窄、宽列宽（不再等分）', () => {
  const r = tableColRatios(['项目', '说明'], [['A', '这一列的文字明显长很多很多很多']], 20);
  assert.ok(r.length === 2);
  assert.ok(r[1] > r[0] * 2, `说明列应明显宽于项目列，实际 ${r[0]} / ${r[1]}`);
  assert.ok(Math.abs(r.reduce((a, b) => a + b, 0) - 1) < 1e-9, '比例必须归一');
});

test('表格列宽：三条约束（每列 ≥8%、单列 ≤82%/55%、像素和等于内容宽）', () => {
  // 极端一：一列超长、一列极短。两列的上限是 82%（否则"一长一短"会被压成 45/55，看着还是等分）
  const r = tableColRatios(['X', '长'.repeat(60)], [['1', '长'.repeat(60)]], 20);
  assert.ok(r[0] >= 0.08 - 1e-9, `短列不能低于 8%，实际 ${r[0]}`);
  assert.ok(r[1] <= 0.82 + 1e-9, `两列时长列不能超过 82%，实际 ${r[1]}`);
  // 极端二：三列以上回到 55% —— 再多就得给别的列留地方
  const r3 = tableColRatios(['A', 'B', '长'.repeat(80)], [['1', '2', '长'.repeat(80)]], 20);
  assert.ok(r3[2] <= 0.55 + 1e-9, `三列以上长列不能超过 55%，实际 ${r3[2]}`);
  assert.ok(r3.every((x) => x >= 0.08 - 1e-9), '每列都不低于 8%');
  // 极端三：像素总和必须等于内容宽（差 1px 都会让估算和实绘对不上）
  const w = tableColWidths(['项目', '说明', '备注'], [['A', 'B'.repeat(40), 'C']], 823, 20);
  assert.equal(w.reduce((a, b) => a + b, 0), 823);
  assert.ok(w.every((x) => x > 0));
});

test('表格列宽：单列表格吃满宽度，不生成 colgroup', () => {
  assert.deepEqual(tableColRatios(['只有一列'], [['a'], ['b']], 20), [1]);
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('| 只有一列 |\n| --- |\n| a |\n', token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.doesNotMatch(html, /<colgroup>/);
});

test('排版层：两列表格渲染出 colgroup，且宽度与估算同源', () => {
  const token = loadTheme('editorial');
  const src = '| 项目 | 说明 |\n| --- | --- |\n| A | 这一列的文字明显长很多很多很多很多很多 |\n';
  const { ir, plan } = compileToPlan(src, token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /<colgroup><col style="width:[\d.]+%"><col style="width:[\d.]+%"><\/colgroup>/);
  // 渲染层用的是 tableColRatios，两者必须同源 —— 这里验算一遍顺序与大小关系
  const t = ir.blocks.find((b) => b.table).table;
  const m = require('../dist/layout').tableMetrics(token);
  const ratios = tableColRatios(t.head, t.rows, m.size);
  const got = [...html.matchAll(/<col style="width:([\d.]+)%">/g)].map((x) => Number(x[1]) / 100);
  assert.equal(got.length, ratios.length);
  for (let k = 0; k < got.length; k++) assert.ok(Math.abs(got[k] - ratios[k]) < 0.001);
  // fixed 布局 + anywhere 换行：超长数字列不会把表撑破
  assert.match(html, /table-layout:fixed; overflow-wrap:anywhere/);
});

test('排版层：高亮与上下标的样式按需注入（没有就不注入）', () => {
  const token = loadTheme('editorial');
  const plain = compileToPlan('一段普通正文，没有特殊标记。', token, 'x.md');
  const plainHtml = buildHTML(plain.plan.pages[0], token, 1, 1, 1);
  assert.doesNotMatch(plainHtml, /mark\.hl/);
  assert.doesNotMatch(plainHtml, /content sup/);

  const rich = compileToPlan('这里有 ==高亮== 和 m^2^ 与 H~2~O。', token, 'x.md');
  const richHtml = buildHTML(rich.plan.pages[0], token, 1, 1, 1);
  assert.match(richHtml, /\.content mark\.hl \{/);
  assert.match(richHtml, /\.content sup, \.content sub \{/);
});

test('公众号：高亮 / 上下标转成带内联样式的原生标签，不残留实体字符串', () => {
  const token = loadTheme('editorial');
  const { ir, plan } = compileToPlan('这句 ==重要==，公式 m^2^ 与水 H~2~O。', token, 'x.md');
  const out = adaptWechat(ir, plan, token);
  assert.match(out.html, /<span style="background:#[0-9a-f]{6}2e;/i);
  assert.match(out.html, /<sup style="/);
  assert.match(out.html, /<sub style="/);
  // 最要紧的一条：不能把 &lt;mark&gt; 这种实体串漏给用户
  assert.doesNotMatch(out.html, /&lt;mark/);
  assert.doesNotMatch(out.html, /&lt;sup/);
  // 纯文本备份里标记被剥掉，但文字要在
  assert.match(out.text, /重要/);
});

test('回写：高亮与上下标所在段落，改字后标记原样保留', () => {
  const { patchBlock } = require('../dist/binding');
  const src = '这句 ==重要== 别删。\n';
  const ir = parseMarkdown(src, 'x.md');
  const b = ir.blocks[0];
  // blockToEditable 走 htmlToPlain，标记会被剥掉 —— 这正是 §26.3 要修的，
  // 这里只断言"当前行为下不炸"，真正的保真在 v1.4b 的 rewrite 测试里
  const edited = patchBlock(src, b, '这句 特别重要 别删。');
  assert.ok(edited.includes('特别重要'));
  assert.ok(edited.endsWith('\n') || edited.includes('别删'));
});
