// P0 回归测试：回写防销毁、跨平台防丢内容、图表防补零与 SVG 注入防护、表单边界、安全反转义
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { rewriteBlock, __internals } = require('../dist/rewrite');
const { adaptWechat, adaptX, blockPlain } = require('../dist/adapters');
const { parseChart } = require('../dist/chart/parse');
const { chartToSVG, chartHeight } = require('../dist/chart/render');
const { formOf, validateForm, renderFormSource, applyForm } = require('../dist/block-forms');
const { renderInline } = require('../dist/inline');
const { safeHtml } = require('../dist/renderer/html');
const { compileToPlan, loadTheme } = require('../dist/compiler');

test('P0 rewriteBlock：image/chart 不再静默销毁为纯文本 alt 或无围栏正文', () => {
  const imgMd = '![封面图](./assets/placeholder-image.svg){frame=polaroid,rotate=2}\n';
  const imgBlock = parseMarkdown(imgMd).blocks[0];
  const imgRes = rewriteBlock(imgMd, imgBlock, '新封面图');
  assert.match(imgRes.markdown, /^!\[新封面图\]\(\.\/assets\/placeholder-image\.svg\)\{frame=polaroid,rotate=2\}$/m);

  const chartMd = '```chart bar\n季度,营收\nQ1,10\nQ2,20\n```\n';
  const chartBlock = parseMarkdown(chartMd).blocks[0];
  const chartRes = rewriteBlock(chartMd, chartBlock, '季度,营收\nQ1,12\nQ2,25');
  assert.match(chartRes.markdown, /^```chart bar\n季度,营收\nQ1,12\nQ2,25\n```$/m);
});

test('P0 rewriteBlock：比较运算 / 行内代码 / 平衡括号链接 / 转义竖线 / emoji 代理对', () => {
  // 比较运算符不能被当作 HTML 标签
  const cmpMd = '条件是 a < b && c > d 成立。\n';
  const cmpBlock = parseMarkdown(cmpMd).blocks[0];
  const cmpRes = rewriteBlock(cmpMd, cmpBlock, '条件是 a < b && c > d 即可。');
  assert.equal(cmpRes.rewritten, false);
  assert.equal(cmpRes.markdown, '条件是 a < b && c > d 即可。\n');

  // 行内代码中的 * 与 | 不应拆出语法标记
  const codeToks = __internals.tokenizeLine('写 `a * b | c` 测试');
  assert.equal(__internals.plainOf(codeToks), '写 a * b | c 测试');

  // URL 含平衡括号、链接文字含 `- ` 不触发 LINE_MARK
  const linkToks = __internals.tokenizeLine('参考 [- 说明](https://example.com/a_(1)) 即可');
  assert.equal(__internals.plainOf(linkToks), '参考 - 说明 即可');

  // diffRange 不截断 UTF-16 代理对
  const d = __internals.diffRange('甲😀乙', '甲😁乙');
  assert.equal('甲😀乙'.slice(0, d.from) + d.insert + '甲😀乙'.slice(d.to), '甲😁乙');
  assert.equal(d.insert, '😁');

  // 表格转义 \| 不被拆列
  const tblMd = '| 字段 | 说明 |\n| --- | --- |\n| a\\|b | 旧值 |\n';
  const tblBlock = parseMarkdown(tblMd).blocks[0];
  const tblRes = rewriteBlock(tblMd, tblBlock, '字段 | 说明\na\\|b | 新值');
  assert.equal(tblRes.rewritten, false);
  assert.ok(tblRes.markdown.includes('a\\|b'));
  assert.ok(tblRes.markdown.includes('新值'));
});

test('P0 adapters：公众号保留图片与实体安全、嵌套有序列表用 ol；X 保留结构化块与完整 URL', () => {
  const token = loadTheme('editorial');
  const md = [
    '# 标题',
    '',
    '字面量 `<div>` 与 a < b，以及 **粗体**。',
    '',
    '![示例](./assets/placeholder-image.svg)',
    '',
    '1. 第一步',
    '   1. 子步一',
    '   2. 子步二',
    '',
    '| 列 | 值 |',
    '| --- | --- |',
    '| 甲 | 1 |',
    '',
    '术语',
    ': 定义文本',
    '',
    '```chart bar',
    '季度,销量',
    'Q1,10',
    '```',
    '',
    '注[^1]。',
    '',
    '[^1]: 脚注说明',
  ].join('\n');
  const { ir, plan } = compileToPlan(md, token);
  const wx = adaptWechat(ir, plan, token);
  assert.match(wx.html, /<figure[^>]*><img /, '公众号 HTML 必须保留图片');
  assert.ok(wx.html.includes('&lt;div&gt;'), '公众号 dec() 不得反转义字面量 <div>');
  assert.ok(wx.html.includes('a &lt; b'), '公众号 dec() 不得反转义 <');
  assert.match(wx.html, /<ol[^>]*>[\s\S]*<ol[^>]*>子步一|<ol[^>]*>[\s\S]*<ol[^>]*><li[^>]*>子步一/, '嵌套有序列表应为 <ol>');
  assert.ok(wx.text.includes('Q1: 销量 10'), '公众号纯文本必须保留图表数据');
  assert.ok(wx.text.includes('[图]'), '公众号纯文本必须保留图片占位');

  const tweets = adaptX(ir, 280);
  const allX = tweets.map((t) => t.text).join('\n');
  assert.ok(allX.includes('甲 | 1'), 'X 推文不得静默丢表格');
  assert.ok(allX.includes('术语') && allX.includes('定义文本'), 'X 推文不得静默丢定义列表');
  assert.ok(allX.includes('脚注说明'), 'X 推文不得静默丢脚注');
  assert.ok(allX.includes('[图]'), 'X 推文不得静默丢图片');

  // 超长文本中的 URL 不能被截断
  const url = 'https://example.com/very/long/path/that/must/stay/intact';
  const longMd = `${'甲'.repeat(120)} ${url} ${'乙'.repeat(60)}`;
  const longTweets = adaptX(parseMarkdown(longMd), 80);
  assert.ok(longTweets.some((t) => t.text.includes(url)), 'URL 必须保持完整落在同一条推文');
  assert.equal(blockPlain({ id: 'x', type: 'image', text: '图注', image: { alt: '图注', src: 'a.png' } }), '[图] 图注');
});

test('P0 chart：CSV 空单元格拒补零、选项校验、JSON 顶层/颜色白名单、多行图例预留', () => {
  assert.throws(() => parseChart('季度,营收,成本\nQ1, ,10', 'chart bar'), /为空，不能补零/);
  assert.throws(() => parseChart('sorted=invalid\n季度,营收\nQ1,10', 'chart bar'), /sorted/);
  assert.throws(() => parseChart('yTicks=0\n季度,营收\nQ1,10', 'chart bar'), /yTicks/);
  assert.throws(() => parseChart('[1,2]', 'chart bar'), /必须是对象/);
  assert.throws(
    () => parseChart(JSON.stringify({
      categories: ['Q1'],
      series: [{ name: 'A', color: '#000" onmouseover="alert(1)' }],
      values: [[10]],
    }), 'chart bar'),
    /颜色值非法/,
  );

  // 首列含 `=` 的 CSV 不应被误吞为选项行
  const eqSpec = parseChart('维度,值\nA=1,10\nB=2,20', 'chart bar');
  assert.equal(eqSpec.categories[0], 'A=1');

  // render 层对绕过 parseChart 的恶意 color 仍兜底过滤
  const token = loadTheme('editorial');
  const svg = chartToSVG({
    type: 'bar',
    categories: ['A', 'B'],
    series: [{ name: 'S1', color: 'red" onclick="x()' }],
    values: [[1, 2]],
    options: {},
    sourceFormat: 'json',
  }, token, 600, 360);
  assert.ok(!svg.includes('onclick='), 'SVG 不得注入属性');

  // 多系列长图例应使 chartHeight 大于单行图例
  const single = { type: 'bar', categories: ['A'], series: [{ name: '甲' }, { name: '乙' }], values: [[1], [2]], options: {}, sourceFormat: 'csv' };
  const multi = {
    type: 'bar',
    categories: ['A'],
    series: Array.from({ length: 8 }, (_, i) => ({ name: `非常长的系列名称编号_${i + 1}` })),
    values: Array.from({ length: 8 }, () => [1]),
    options: {},
    sourceFormat: 'csv',
  };
  assert.ok(chartHeight(multi, token, 500) > chartHeight(single, token, 500), '多行图例必须预留额外高度');
});

test('P0 block-forms：图表保留首列表头与禁补零、装裱下界精确、拒块边界破坏、脚注悬空警告', () => {
  const chartMd = '```chart bar\n月份,营收\n1月,10\n2月,20\n```\n';
  const cb = parseMarkdown(chartMd).blocks[0];
  const cf = formOf(cb, chartMd);
  assert.equal(cf.categoryLabel, '月份');
  const rendered = renderFormSource(cf).join('\n');
  assert.ok(rendered.includes('月份,营收'), '应保留原首列表头');
  assert.throws(() => renderFormSource({ ...cf, series: [{ name: '营收', values: [10, undefined] }] }), /不能自动补零/);

  // borderWidth/radius/pad 不允许负数
  assert.throws(() => validateForm({ kind: 'image', alt: 'a', src: 'a.png', frame: { borderWidth: -5 } }, 'image'), /0\.\.40/);
  assert.throws(() => validateForm({ kind: 'image', alt: 'a', src: 'a.png', frame: { radius: -1 } }, 'image'), /0\.\.48/);
  assert.throws(() => validateForm({ kind: 'image', alt: 'a', src: 'a.png', frame: { pad: -1 } }, 'image'), /0\.\.60/);

  // 禁止在指令/术语表单里注入破坏块边界的行
  assert.throws(() => validateForm({ kind: 'quote', cite: '', text: '第一行\n:::\n第二行' }, 'quote'), /:::/);
  assert.throws(() => validateForm({ kind: 'steps', title: '', items: ['```js'] }, 'steps'), /围栏/);
  assert.throws(() => validateForm({ kind: 'deflist', items: [{ term: ': 非法', def: '定义' }] }, 'deflist'), /不能以 :/);

  // 删除仍被正文引用的脚注时给出警告
  const fnMd = '正文引用[^1]。\n\n[^1]: 原文\n[^2]: 备用\n';
  const fb = parseMarkdown(fnMd).blocks.find((b) => b.type === 'footnotes');
  const res = applyForm(fnMd, fb, { kind: 'footnotes', items: [{ id: '2', text: '备用' }] });
  assert.ok(res.warnings?.some((w) => w.includes('[^1]')), '应警告悬空引用 [^1]');
});

test('P0 safeHtml 与行内图协议校验', () => {
  assert.equal(safeHtml('&lt;strong&gt;字面量&lt;/strong&gt;'), '&lt;strong&gt;字面量&lt;/strong&gt;');
  assert.equal(safeHtml('&lt;code&gt;x&lt;/code&gt;'), '&lt;code&gt;x&lt;/code&gt;');
  const badInlineImg = renderInline('![恶意](javascript:alert(1))');
  assert.ok(!badInlineImg.includes('<img'), '危险协议行内图不得生成 <img>');
  assert.ok(badInlineImg.includes('javascript:alert(1)'));
});
