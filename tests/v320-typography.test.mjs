// v3.0 审计 C 批守门：成品排版层级与视觉
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTheme, compileToPlan } from '../dist/compiler.js';
import { buildHTML, buildPDFHTML } from '../dist/renderer.js';
import { typeSizes, FONT_SIZE_PARTS, subsectionSize } from '../dist/design/type-parts.js';
import { estimateHeight } from '../dist/layout.js';

const editorial = loadTheme('editorial');
const dark = loadTheme('dark');

test('C1 封面 h1 与 coverTitle 同源，不新增 FONT_SIZE_PARTS 键', () => {
  assert.equal(FONT_SIZE_PARTS.length, 30);
  const r = compileToPlan('# 封面标题\n\n正文', editorial);
  const html = buildHTML(r.plan.pages[0], r.token, 1, 1, 1);
  assert.equal(Number(/\.cover h1 \{ font-size:(\d+)px/.exec(html)[1]), typeSizes(editorial).coverTitle);
  const custom = loadTheme('editorial');
  custom.type.sizes = { ...(custom.type.sizes || {}), coverTitle: 72 };
  const html2 = buildHTML(compileToPlan('# 短封面', custom).plan.pages[0], custom, 1, 1, 1);
  assert.equal(Number(/\.cover h1 \{ font-size:(\d+)px/.exec(html2)[1]), 72);
});

test('C2 标题层级拆解：### / #### 独立 h3/h4，与估算同源，防孤儿', () => {
  const r = compileToPlan('# 封面\n\n## 章\n\n### 节\n\n#### 小节', editorial);
  const html = buildHTML(r.plan.pages[0], r.token, 1, 1, 1);
  assert.match(html, /<h3>节<\/h3>/);
  assert.match(html, /<h4>小节<\/h4>/);
  assert.equal(Number(/h3,h4 \{ font-size:(\d+)px/.exec(html)[1]), Math.round(subsectionSize(editorial)));
  const sub = r.plan.slots.find((x) => x.block.level === 3).block;
  assert.equal(r.plan.slots.find((x) => x.block.level === 3).variant, 'subsection');
  const h3 = Math.round(subsectionSize(editorial));
  assert.equal(estimateHeight({ block: sub, variant: 'subsection' }, editorial),
    Math.max(1, Math.ceil(sub.text.length * h3 / Math.max(1, editorial.canvas.width - editorial.space.cardPadding * 2))) * h3 * 1.45
    + Math.round(typeSizes(editorial).chrome * 0.6) + Math.round(editorial.space.unit * 3.5));
});

test('C3 callout 扣左右 64px、暗色代码块令牌、浅色主题未配置逐项不变', () => {
  const long = '这是一段很长的证据说明文字，'.repeat(12);
  const cw = editorial.canvas.width - editorial.space.cardPadding * 2;
  const z = typeSizes(editorial);
  const n = Math.max(1, Math.ceil(long.length * z.callout / (cw - 64)));
  const blk = { id: 'b1', type: 'paragraph', text: long, src: { start: 0, end: 0 } };
  assert.equal(estimateHeight({ block: blk, variant: 'callout' }, editorial),
    n * z.callout * editorial.type.lineHeight + 64 + 6 + Math.round(editorial.space.unit * 3.5));
  const dh = buildHTML(compileToPlan('```js\nconst a=1;\n```', dark).plan.pages[0], dark, 1, 1, 1);
  assert.match(dh, /pre \{ background:#0B0D12; color:#DCE2EC;/);
  const lh = buildHTML(compileToPlan('```js\nconst a=1;\n```', editorial).plan.pages[0], editorial, 1, 1, 1);
  assert.match(lh, new RegExp(`pre \\{ background:${editorial.color.fg}; color:${editorial.color.bg};`));
});

test('C4 PDF @page 与宽表/紧贴页脚预警', () => {
  const pdf = buildPDFHTML(compileToPlan('# 标题', dark).plan.pages, dark);
  assert.match(pdf, /@page \{ size: 1080px 1440px; margin: 0; \}/);
  const wide = '| ' + Array.from({ length: 8 }, (_, i) => '列' + (i + 1)).join(' | ') + ' |\n| ' + Array.from({ length: 8 }, () => '---').join(' | ') + ' |\n| ' + Array.from({ length: 8 }, () => '值').join(' | ') + ' |';
  const r = compileToPlan(wide, editorial);
  assert.ok((r.plan.warnings || []).some((w) => w.kind === 'wide-table' && w.page === 1));
  const html = buildHTML(r.plan.pages[0], r.token, 1, 1, 1);
  assert.ok(!html.includes('page-warn'), '预警不得写入产出 HTML');
});
