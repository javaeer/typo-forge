// 核心流水线测试：解析 → 标注 → 排版 → 源码回写
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { annotateAll } = require('../dist/annotator');
const { buildPlan } = require('../dist/layout');
const { loadTheme } = require('../dist/compiler');
const { patchBlock, blockToEditable } = require('../dist/binding');
const { buildHTML } = require('../dist/renderer');

const MD = `# 主标题

这是第一段正文，包含**强调**内容。

## 二级标题

1. 第一步
2. 第二步

> 一句引用

- 无序项

\`\`\`js
const a = 1;
\`\`\`
`;

test('解析器：识别全部基础块类型', () => {
  const ir = parseMarkdown(MD);
  const types = new Set(ir.blocks.map((b) => b.type));
  for (const t of ['heading', 'paragraph', 'list', 'quote', 'code']) {
    assert.ok(types.has(t), `缺少块类型 ${t}`);
  }
  assert.ok(ir.blocks.every((b) => b.id && b.type), '每个块必须有 id 与 type');
});

test('解析器：每个块都带源码行号（双向绑定前提）', () => {
  const ir = parseMarkdown(MD);
  for (const b of ir.blocks) {
    assert.ok(b.src && Number.isInteger(b.src.start) && Number.isInteger(b.src.end), `块 ${b.id} 缺 src`);
    assert.ok(b.src.end >= b.src.start, `块 ${b.id} 行号区间非法`);
  }
});

test('标注器：有序列表判为 sequence，无序判为 narrate', () => {
  const ir = parseMarkdown(MD);
  const blocks = annotateAll(ir.blocks);
  const ordered = blocks.find((b) => b.type === 'list' && b.ordered);
  const bullet = blocks.find((b) => b.type === 'list' && !b.ordered);
  assert.equal(ordered.annotate.intent, 'sequence');
  assert.equal(bullet.annotate.intent, 'narrate');
});

test('排版：每页估算高度不超过画布内容区', () => {
  const token = loadTheme('editorial');
  const ir = parseMarkdown(MD);
  const plan = buildPlan(annotateAll(ir.blocks), token);
  const capacity = token.canvas.height - token.space.cardPadding * 2 - 90;
  for (const page of plan.pages) {
    const h = page.reduce((s, x) => s + x.estimated, 0);
    assert.ok(h <= capacity * 1.02, `页面超高：${Math.round(h)} > ${Math.round(capacity)}`);
  }
});

test('排版：所有块都有版式变体，且约束齐全', () => {
  const token = loadTheme('editorial');
  const plan = buildPlan(annotateAll(parseMarkdown(MD).blocks), token);
  assert.ok(plan.slots.every((s) => typeof s.variant === 'string' && s.variant.length > 0));
  assert.ok(plan.constraints.includes('no-overflow'));
});

test('源码回写：只替换目标块，其余字节原样保留', () => {
  const ir = parseMarkdown(MD);
  const target = ir.blocks.find((b) => b.type === 'paragraph');
  const patched = patchBlock(MD, target, '改写后的正文。');
  assert.ok(patched.includes('改写后的正文。'), '未写入新内容');
  assert.ok(!patched.includes('这是第一段正文'), '旧内容未移除');
  // 其他块必须逐字保留
  assert.ok(patched.includes('## 二级标题'));
  assert.ok(patched.includes('> 一句引用'));
  assert.ok(patched.includes('const a = 1;'));
  // 行数变化应只影响目标块
  assert.equal(patched.split('\n').length, MD.split('\n').length);
});

test('源码回写：可编辑内容不带 markdown 标记', () => {
  const ir = parseMarkdown(MD);
  const p = ir.blocks.find((b) => b.type === 'paragraph');
  const text = blockToEditable(p);
  assert.equal(typeof text, 'string');
  assert.ok(!text.includes('**'), '可编辑文本不应包含加粗标记');
});

test('渲染：同一输入两次生成 HTML 字节一致', () => {
  const token = loadTheme('editorial');
  const plan = buildPlan(annotateAll(parseMarkdown(MD).blocks), token);
  const a = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  const b = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.equal(a, b);
  assert.ok(!/NaN|undefined|Infinity/.test(a), 'HTML 含非法数值');
});
