// v2.5.0 C3 布局同源补齐：C6–C12
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateHeight, splitBlock, slotGap, decideVariant, wrapLines,
  contentUsableHeight, hasChapterNav, wideTableDiagnosis, defMetrics,
} from '../dist/layout.js';
import { loadTheme, compileToPlan } from '../dist/compiler.js';

const t = loadTheme('editorial');
const cw = t.canvas.width - t.space.cardPadding * 2;
const body = t.type.scale[2];

const para = (id, text) => ({ id, type: 'paragraph', text });

test('C6 pull-quote 行高取 token.type.lineHeight（估算与实绘 CSS 同源）', () => {
  const b = para('q1', '引用里的一行文字');
  const h1 = estimateHeight({ block: b, variant: 'pull-quote' }, t);
  const expect1 = Math.max(1, 1) * (body + 2) * t.type.lineHeight + 32 + slotGap(t);
  assert.equal(h1, expect1, `单行引用高度应为 (body+2)*lineHeight+32+gap，实际 ${h1} vs ${expect1}`);

  // 换一套行高，估算必须跟着变（不能是写死的 1.6）
  const t2 = { ...t, type: { ...t.type, lineHeight: 2.0 } };
  const h2 = estimateHeight({ block: b, variant: 'pull-quote' }, t2);
  assert.equal(h2, (body + 2) * 2.0 + 32 + slotGap(t2));
  assert.notEqual(h1, h2, '行高变化必须反映到引用块估算');
});

test('C7 定义列表：同术语多条定义只算一次术语行，术语之间有 itemGap', () => {
  const m = defMetrics(t);
  const mk = (defList) => ({ id: 'dl', type: 'deflist', text: '', defList });
  const sameTerm = estimateHeight({ block: mk([
    { term: '术语甲', def: '定义一' },
    { term: '术语甲', def: '定义二' },
  ]), variant: 'deflist' }, t);
  const diffTerm = estimateHeight({ block: mk([
    { term: '术语甲', def: '定义一' },
    { term: '术语乙', def: '定义二' },
  ]), variant: 'deflist' }, t);
  assert.ok(Math.abs(diffTerm - sameTerm - (m.itemGap + m.termSize * 1.5)) < 1e-6, `不同术语应多出一个术语行 + itemGap，实际差 ${diffTerm - sameTerm}`);
});

test('C7 定义列表拆分：切点落在术语边界，不拆开同一术语的多条定义', () => {
  const m = defMetrics(t);
  const items = [
    { term: '术语甲', def: '定义一' },
    { term: '术语甲', def: '定义二' },
    { term: '术语甲', def: '定义三' },
    { term: '术语乙', def: '定义四' },
    { term: '术语乙', def: '定义五' },
  ];
  const block = { id: 'dl', type: 'deflist', text: '', defList: items };
  const headH = (n) => estimateHeight({
    block: { ...block, defList: items.slice(0, n) }, variant: 'deflist',
  }, t) + 1;

  // 只装得下前 2 条 → 第 3 条仍是「术语甲」，切在 2 处会拆开同术语，必须返回 null
  assert.equal(splitBlock(block, t, headH(2), []), null, '不得在术语内部切开');
  // 装得下前 3 条 → 切在「术语乙」之前
  const parts = splitBlock(block, t, headH(3), []);
  assert.ok(parts, '应在术语边界拆出');
  assert.equal(parts.head.defList.length, 3);
  assert.equal(parts.tail.defList.length, 2);
  assert.equal(parts.head.defList.at(-1).term, '术语甲');
  assert.equal(parts.tail.defList[0].term, '术语乙');
  assert.ok(m.itemGap > 0);
});

test('C8 stat 指令块 note 按实际折行估高（长注释不再固定算 1 行）', () => {
  const mk = (note) => ({
    id: 's1', type: 'directive', text: '',
    directive: { kind: 'stat', value: '87%', label: '完成率', note, items: [] },
  });
  const short = estimateHeight({ block: mk('来源：季度报表'), variant: 'stat' }, t);
  const longNote = '来源：季度报表 · '.repeat(20) + '口径说明很长需要折成多行';
  const long = estimateHeight({ block: mk(longNote), variant: 'stat' }, t);
  const noteSize = t.type.scale[0];
  const linesLong = wrapLines(longNote, noteSize, cw);
  assert.ok(linesLong >= 2, `长 note 应折成多行，实际 ${linesLong}`);
  assert.ok(Math.abs(long - short - (linesLong - 1) * noteSize * 1.6) < 1e-6, `note 增量必须等于多出的折行数 × noteSize × noteLH，实际 ${long - short}`);
});

test('C9 章节导航占位：有 prev/next 时 contentUsableHeight 扣除 .fm-nav 行高', () => {
  const base = contentUsableHeight(t);
  const t2 = { ...t, chrome: { ...t.chrome, prev: '上一章' } };
  assert.equal(hasChapterNav(t), false);
  assert.equal(hasChapterNav(t2), true);
  const nav = Math.round(t.type.scale[0] * 1.6) + 12;
  assert.equal(contentUsableHeight(t2), base - nav, '导航行必须从可用高度里扣掉');
  const t3 = { ...t, chrome: { ...t.chrome, next: '下一章' } };
  assert.equal(contentUsableHeight(t3), base - nav);
  const t4 = { ...t, chrome: { ...t.chrome, prev: '', next: '' } };
  assert.equal(hasChapterNav(t4), false, '空字符串不渲染导航');
  assert.equal(contentUsableHeight(t4), base);
});

test('C10 引用容器 ≥2 子块即可拆（每边至少 1 块）', () => {
  const c1 = para('q1', '引用内第一段');
  const c2 = para('q2', '引用内第二段');
  const quote = { id: 'q', type: 'quote', text: '', children: [c1, c2] };
  const h1 = estimateHeight({ block: c1, variant: 'prose' }, t);
  const maxH = 32 + h1 + slotGap(t) + 1;
  const parts = splitBlock(quote, t, maxH, []);
  assert.ok(parts, '2 个子块的引用应可拆');
  assert.equal(parts.head.children.length, 1);
  assert.equal(parts.tail.children.length, 1);
  assert.equal(parts.head.id, 'qa');
  assert.equal(parts.tail.id, 'qb');
});

test('C10 表格 ≥2 行即可拆（表头 + 至少 1 行，续页重复表头）', () => {
  const table = {
    id: 'tb', type: 'table', text: '',
    table: { head: ['列一', '列二'], rows: [['甲', '乙'], ['丙', '丁']] },
  };
  const parts = splitBlock(table, t, 2000, []);
  assert.ok(parts, '2 行表格应可拆');
  assert.equal(parts.head.table.rows.length, 1);
  assert.equal(parts.tail.table.rows.length, 1);
  assert.deepEqual(parts.tail.table.head, ['列一', '列二'], '续页必须重复表头');
});

test('C11 引用容器估算透传 plugins：内部块变体与顶层同源', () => {
  const child = para('p1', '引用内的段落');
  const quote = { id: 'q', type: 'quote', text: '', children: [child] };
  const plain = estimateHeight({ block: quote, variant: 'quote-nest' }, t, []);
  const plugin = { name: 'p', onVariant: (_b, v) => (v === 'prose' ? 'callout' : v) };
  assert.equal(decideVariant(child, [plugin]), 'callout');
  const withPlugin = estimateHeight({ block: quote, variant: 'quote-nest' }, t, [plugin]);
  assert.equal(withPlugin - plain, 70, 'callout 比 prose 多 64+6 的内边距，插件必须作用于引用内子块');
});

test('C12 宽表诊断用应用覆盖后的 docToken（与实绘同源）', () => {
  const wide = {
    head: Array.from({ length: 12 }, (_, i) => `列${i + 1}`),
    rows: [Array.from({ length: 12 }, () => '值')],
  };
  const dw = wideTableDiagnosis(wide, t);
  assert.equal(dw.columns, 12);
  assert.equal(dw.tooWide, true);
  assert.ok(dw.suggestion.includes('分栏'));

  const narrow = { head: ['甲', '乙', '丙', '丁', '戊', '己'], rows: [['1', '2', '3', '4', '5', '6']] };
  const dn = wideTableDiagnosis(narrow, t);
  assert.equal(dn.tooWide, false, `默认主题下 2 列表格不应判宽表：${dn.minColWidth} < ${dn.minReadable}`);

  // 正文字号翻倍 → 最小可读列宽翻倍，同一张表变成「过窄」
  const big = { ...t, type: { ...t.type, scale: t.type.scale.map((v, i) => (i === 2 ? v * 2 : v)) } };
  const db = wideTableDiagnosis(narrow, big);
  assert.equal(db.minReadable, dn.minReadable * 2);
  assert.equal(db.tooWide, true, '诊断必须跟随 docToken 的字号而不是主题默认');

  // compileToPlan 返回的 token 是覆盖后的 docToken（frontmatter prev/next 生效）
  const md = `---\nprev: 上一章\n---\n\n# 标题\n\n正文\n`;
  const { token: docToken } = compileToPlan(md, t);
  assert.equal(hasChapterNav(docToken), true);
  assert.equal(contentUsableHeight(docToken), contentUsableHeight(t) - (Math.round(t.type.scale[0] * 1.6) + 12));
});
