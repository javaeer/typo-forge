// P1 回归测试：布局/分页/解析/指标/渲染同源性与边界修复
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseMarkdown } from '../dist/parser.js';
import {
  effectiveLineHeight,
  slotGap,
  splitBlock,
  estimateHeight,
  contentUsableHeight,
} from '../dist/layout.js';
import { textWidthCoarse, titleScaleFor } from '../dist/metrics.js';
import { buildHTML } from '../dist/renderer/html.js';
import { applyOverrides } from '../dist/design/override.js';

const baseTheme = JSON.parse(fs.readFileSync('themes/editorial.json', 'utf8'));

test('P1-1 effectiveLineHeight 与 slotGap 跟随 densityMultiplier（compact / airy）', () => {
  const normal = applyOverrides(baseTheme, { density: 'normal' }).token;
  const compact = applyOverrides(baseTheme, { density: 'compact' }).token;
  const airy = applyOverrides(baseTheme, { density: 'airy' }).token;
  assert.ok(effectiveLineHeight(compact) < effectiveLineHeight(normal), 'compact 行高应小于 normal');
  assert.ok(effectiveLineHeight(airy) > effectiveLineHeight(normal), 'airy 行高应大于 normal');
  assert.ok(slotGap(compact) < slotGap(normal), 'compact 段距应小于 normal');
  assert.ok(slotGap(airy) > slotGap(normal), 'airy 段距应大于 normal');
});

test('P1-2 splitBlock：无标点长段、callout 段、无序列表不挂 listStart、代码首段不计 contH、单子块引用拆分', () => {
  // 无标点超长纯文本段落（超过单页）
  const unpunct = '长'.repeat(900);
  const pBlock = parseMarkdown(unpunct, 'p.md').blocks[0];
  const pSplit = splitBlock(pBlock, baseTheme, 400);
  assert.ok(pSplit, '无标点长段应能按码点拆分');
  assert.equal(pSplit.head.text + pSplit.tail.text, unpunct);

  // 无序列表拆分不应给 tail 挂 listStart
  const ulMd = Array.from({ length: 12 }, (_, i) => `- 列表项 ${i + 1} 内容`).join('\n');
  const ulBlock = parseMarkdown(ulMd, 'u.md').blocks[0];
  const ulSplit = splitBlock(ulBlock, baseTheme, 420);
  assert.ok(ulSplit, '长无序列表应可拆');
  assert.equal(ulSplit.tail.listStart, undefined, '无序列表 tail 不应带 listStart');

  // 有序列表拆分应延续 listStart
  const olMd = Array.from({ length: 12 }, (_, i) => `${i + 1}. 有序项 ${i + 1} 内容`).join('\n');
  const olBlock = parseMarkdown(olMd, 'o.md').blocks[0];
  const olSplit = splitBlock(olBlock, baseTheme, 420);
  assert.ok(olSplit, '长有序列表应可拆');
  assert.ok(olSplit.tail.listStart && olSplit.tail.listStart > 1, '有序列表 tail 应延续 listStart');

  // 代码首段不计 contH，只有已续块才计 contH；且优先切在换行边界
  const codeLines = Array.from({ length: 10 }, (_, i) => `const v${i} = ${i};`).join('\n');
  const codeBlock = parseMarkdown('```js\n' + codeLines + '\n```', 'c.md').blocks[0];
  const small = baseTheme.type.scale[0];
  const lineH = small * 1.6;
  const exactForFour = slotGap(baseTheme) + 4 * lineH + 72 + 2;
  const cSplit = splitBlock(codeBlock, baseTheme, exactForFour);
  assert.ok(cSplit, '代码首段在 4 行高度内应可拆（不应预扣 contH）');
  assert.equal(cSplit.head.text.split('\n').length, 4);
  assert.equal(cSplit.tail.codeContinued, true);

  // 单子块引用容器（含超长无序列表）应能递归拆开
  const bigQuote = Array.from({ length: 14 }, (_, i) => `> - 引用内列表项 ${i + 1} 内容`).join('\n');
  const qList = parseMarkdown(bigQuote, 'q.md').blocks[0];
  const qBlock = { id: 'q1', type: 'quote', text: '', children: [qList] };
  const qSplit = splitBlock(qBlock, baseTheme, 420);
  assert.ok(qSplit, '单子块超长引用应可拆');
  assert.equal(qSplit.head.type, 'quote');
  assert.equal(qSplit.tail.type, 'quote');

  // callout 变体段落拆分应使用 callout 尺寸/内边距
  const calloutText = '提示：' + '重要说明内容。'.repeat(60);
  const calloutBlock = {
    id: 'co1',
    type: 'paragraph',
    text: calloutText,
    annotate: { intent: 'evidence', weight: 1, role: 'callout' },
  };
  const coSplit = splitBlock(calloutBlock, baseTheme, 460);
  assert.ok(coSplit, 'callout 长段应可拆');
  const headH = estimateHeight({ block: coSplit.head, variant: 'callout' }, baseTheme);
  assert.ok(headH <= 460 + 1, `callout 切分后首段过高: ${headH}`);
});

test('P1-3 contentUsableHeight 在极小画布上允许返回 0 而不是强行钳制为 200', () => {
  const tiny = {
    ...baseTheme,
    canvas: { width: 320, height: 120 },
    space: { ...baseTheme.space, cardPadding: 60 },
  };
  assert.equal(contentUsableHeight(tiny, 1, 1, false), 0);
});

test('P1-4 renderer/html 透传 plugins 到 quote-nest 且 dense 不被代码块误触发', () => {
  const plugin = {
    name: 'test-callout',
    rules: [
      {
        when: (b) => b.type === 'paragraph' && b.text.includes('触发插件'),
        variant: 'callout',
      },
    ],
  };
  const ir = parseMarkdown('> 触发插件\n', 'q.md');
  const html = buildHTML(
    [{ block: { ...ir.blocks[0], children: parseMarkdown('触发插件', 'i.md').blocks }, variant: 'quote-nest' }],
    baseTheme,
    1,
    1,
    1,
    [plugin]
  );
  assert.ok(html.includes('callout'), 'quote-nest 内块应套用传入的 plugin 变体');

  // 大段代码块不应把页面误判为 dense 样式（缩紧正文行高/字号）
  const codeOnly = parseMarkdown('```js\n' + 'const x = 1;\n'.repeat(40) + '```', 'd.md');
  const codeHtml = buildHTML(
    [{ block: codeOnly.blocks[0], variant: 'code-block' }],
    baseTheme,
    1,
    1,
    1
  );
  assert.ok(!codeHtml.includes('class="page dense"'), '仅含长代码块的页面不应误挂 dense 类');
  assert.ok(!codeHtml.includes('data-dense="true"'), '仅含长代码块的页面不应触发 dense');
});

test('P1-5 parser：围栏一致性、波浪线未闭合指令、表格边界、引用内嵌套列表与续行、定义列表守卫、图片行号与括号、frontmatter', () => {
  // CommonMark 围栏一致：info string 含反引号的反引号行不是代码围栏，parseBlocks / collectFootnotes / maskCodeForScan 一致
  const fenceMd = '```js `inline`\n[^1]: note-one\n```\n\n正文[^1]。';
  const fIr = parseMarkdown(fenceMd, 'f.md');
  assert.notEqual(fIr.blocks[0].type, 'code', 'info string 含反引号不应被识别为围栏代码块');
  const fnBlock = fIr.blocks.find((b) => b.type === 'footnotes');
  assert.ok(fnBlock, 'collectFootnotes 应与 parseBlocks 一致收集 [^1]');
  assert.equal(fnBlock.footnotes[0].text, 'note-one');
  assert.ok(!fIr.diagnostics.some((d) => d.code === 'FN-001'), '不应因围栏判断不一致误报 FN-001');

  // 未闭合指令遇到 ~~~ 围栏应停住并报错
  const dirMd = ':::stat 10\n说明\n~~~\nconst a = 1;\n~~~';
  assert.throws(() => parseMarkdown(dirMd, 'd.md'), /未闭合/);

  // 表格不应吞入后续的 # 标题 / > 引用 / ``` 围栏
  const tblMd = '| A | B |\n| - | - |\n| 1 | 2 |\n# 下节\n> 引用';
  const tIr = parseMarkdown(tblMd, 't.md');
  assert.equal(tIr.blocks[0].type, 'table');
  assert.equal(tIr.blocks[0].table.rows.length, 1);
  assert.equal(tIr.blocks[1].type, 'heading');
  assert.equal(tIr.blocks[2].type, 'quote');

  // 引用内多级嵌套列表保留层级
  const qListMd = '> - 一级\n>   - 二级\n>     - 三级';
  const qlIr = parseMarkdown(qListMd, 'ql.md');
  const qList = qlIr.blocks[0].children ? qlIr.blocks[0].children[0] : qlIr.blocks[0];
  assert.equal(qList.type, 'list');
  assert.ok(qList.listTree.some((it) => it.depth === 2), '引用内三级嵌套列表不应被拍平');

  // 引用内列表续行合并到同一项
  const qContMd = '> - 第一行\n>   续行内容';
  const qcIr = parseMarkdown(qContMd, 'qc.md');
  const qcList = qcIr.blocks[0].children ? qcIr.blocks[0].children[0] : qcIr.blocks[0];
  assert.equal(qcList.listTree.length, 1);
  assert.ok(qcList.listTree[0].text.includes('续行内容'));

  // 定义列表不应把 --- / - 项 / ~~~ 围栏 / 独立图片吞为下一术语
  const defMd = '术语\n: 定义\n---\n\n术语2\n: 定义2\n- 列表';
  const defIr = parseMarkdown(defMd, 'def.md');
  assert.equal(defIr.blocks[0].type, 'deflist');
  assert.ok(defIr.blocks.some((b) => b.type === 'divider'), '--- 不应被吞进 deflist');
  assert.ok(defIr.blocks.some((b) => b.type === 'list'), '- 列表 不应被吞进 deflist');

  // frontmatter 后显式空 title 不被 H1 覆盖、未整串闭合引号原样保留、带平衡括号 URL 的独立图片与上一段拆开
  const imgMd = '---\ntitle: ""\nsubtitle: "a" b "c"\n---\n\n# Fallback\n段落一\n![配图](https://example.com/a_(b).png)\n';
  const imgIr = parseMarkdown(imgMd, 'img.md');
  assert.equal(imgIr.meta.title, '', '显式空 title 不应被 H1 覆盖');
  assert.equal(imgIr.meta.frontmatter.subtitle, '"a" b "c"', '未整串闭合的双引号值应原样保留');
  const imgBlock = imgIr.blocks.find((b) => b.image);
  assert.ok(imgBlock, '带括号 URL 的独立图片应正确解析且与上一段拆开');
  assert.equal(imgBlock.image.src, 'https://example.com/a_(b).png');

  // 非法图片帧报错行号应含 frontmatter 偏移（第 8 行）
  const badImgMd = '---\ntitle: ""\nsubtitle: "a" b "c"\n---\n\n# Fallback\n段落一\n![配图](https://example.com/a_(b).png){frame=bogus}\n';
  assert.throws(() => parseMarkdown(badImgMd, 'img.md'), /第 8 行/);
});

test('P1-6 metrics：HTML 实体 &amp; 在 textWidthCoarse / titleScaleFor 中按解码后宽度估算', () => {
  assert.equal(textWidthCoarse('A &amp; B', 20), textWidthCoarse('A & B', 20));
  assert.deepEqual(titleScaleFor('A &amp; B', 600, 32), titleScaleFor('A & B', 600, 32));
});
