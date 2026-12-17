// A1 内容正确性硬修复回归测试（v2.3.0）
// 覆盖 8 项：表格拆页列宽同源 / 列表续号 / 超高块拒绝 / 题注估高 /
// 竖图盒一致 / 通用文本首块 / 图例不丢系列 / 脚注未定义引用诊断
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadTheme } = require(path.join(root, 'dist/compiler.js'));
const { parseMarkdown } = require(path.join(root, 'dist/parser.js'));
const { annotateAll } = require(path.join(root, 'dist/annotator.js'));
const layout = require(path.join(root, 'dist/layout.js'));
const { estimateHeight, decideVariant } = layout;
const token = loadTheme('editorial');

// A1-1 表格拆页列宽与估算同源：宽列折行多的表格，拆页判断不得用等宽低估
test('A1-1 表格拆页列宽与估算同源（宽列长文本不被低估）', () => {
  const src = '| 项 | 说明 |\n|---|---|\n'
    + Array.from({ length: 10 }, (_, i) => `| 甲 | ${'很长的内容'.repeat(8)}行${i} |`).join('\n');
  const b = parseMarkdown(src).blocks[0];
  const parts = layout.splitBlock(b, token, 700);
  assert.ok(parts, '应能拆开');
  assert.equal(parts.head.table.rows.length + parts.tail.table.rows.length, b.table.rows.length, '不丢行');
  // 拆出来的每半高度都不得超过预算（同源列宽下拆页判断才准）
  assert.ok(estimateHeight({ block: parts.head, variant: 'table' }, token) <= 700, 'head 不超预算');
});

// A1-2 列表续号按顶层项，子项不占号
test('A1-2 有序列表续号按顶层项递增', () => {
  const src = '1. 甲\n   1. 甲一\n   1. 甲二\n2. 乙\n   1. 乙一\n3. 丙\n4. 丁\n5. 戊\n6. 己';
  const b = parseMarkdown(src).blocks[0];
  const parts = layout.splitBlock(b, token, 500);
  assert.ok(parts, '足够空间时应能拆开');
  const topDepth = Math.min(...parts.head.listTree.map((t) => t.depth));
  const topCount = parts.head.listTree.filter((t) => t.depth === topDepth).length;
  assert.equal(parts.tail.listStart, 1 + topCount, '续号=1+顶层项数，不含子项');
});

// A1-3 超高单块明确拒绝，错误含块类型/行号/估算/可用/建议
test('A1-3 超高且不可拆的块抛 LayoutOverflowError 且字段齐全', () => {
  const { LayoutOverflowError } = layout;
  // 一个 200 行的代码块（无空行，splitBlock 不拆 code）
  const src = '# 标题\n\n```\n' + Array.from({ length: 200 }, (_, i) => `line_${i} = ${'x'.repeat(40)}`).join('\n') + '\n```';
  assert.throws(() => layout.buildPlan(annotateAll(parseMarkdown(src).blocks), token), (e) => {
    assert.ok(e instanceof LayoutOverflowError, '应是 LayoutOverflowError');
    assert.equal(e.code, 'LAYOUT_OVERFLOW');
    assert.ok(e.detail.blockType);
    assert.ok(e.detail.estimated > e.detail.usable);
    assert.ok(e.detail.suggestion.length > 0);
    assert.ok(e.message.includes('源码第'));
    return true;
  });
});

test('A1-3 超高正文段落可安全拆分（不被误拒）', () => {
  const long = ['# 标题', ''];
  for (let i = 0; i < 40; i++) long.push(`第 ${i} 段正文，写点够长的内容让分页发生。`);
  const blocks = parseMarkdown(long.join('\n')).blocks;
  const plan = layout.buildPlan(blocks, token);
  assert.ok(plan.pages.length >= 2, '超高段落拆成多页');
  const totalText = plan.pages.flat().filter((s) => s.block.type === 'paragraph').map((s) => s.block.text).join('');
  const srcText = blocks.filter((b) => b.type === 'paragraph').map((b) => b.text).join('');
  assert.equal(totalText, srcText, '拆分后正文一字不丢');
});

// A1-4 图片题注按行估高：长题注比单行题注估得高
test('A1-4 长题注估高于单行题注', () => {
  const img = { width: 1200, height: 800, src: 'x.png', alt: '' };
  const short = { type: 'image', text: '短题注', image: img };
  const long = { type: 'image', text: '这是一个非常长的图片题注'.repeat(12), image: img };
  const hShort = estimateHeight({ block: short, variant: 'image' }, token);
  const hLong = estimateHeight({ block: long, variant: 'image' }, token);
  assert.ok(hLong > hShort, `长题注应更高：${hLong} > ${hShort}`);
});

// A1-5 竖图盒一致：imageBox 高度受 62% 上限约束（渲染层固定 height 用它）
test('A1-5 竖图盒高度受画布 62% 上限约束', () => {
  const tall = { width: 100, height: 5000 };
  const box = layout.imageBox(tall, token);
  assert.equal(box.height, Math.round(token.canvas.height * 0.62), '超高竖图被限制在 62%');
});

// A1-6 通用文本首块超限不再整块丢失
test('A1-6 通用文本首块超限时正文不为空且分 part', async () => {
  const { execFileSync } = require('child_process');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-a1-generic-'));
  // 首块是一个 600 字段落（不触发排版溢出，但超过 threads 的 500 字上限）
  const src = '# 标题\n\n' + '这是一段很长的正文内容，用于测试首块超限时不被整块丢弃。'.repeat(20) + '\n\n正文第二块。';
  const f = path.join(tmp, 'in.md');
  fs.writeFileSync(f, src);
  execFileSync(process.execPath, [path.join(root, 'dist/cli.js'), 'render', f, '--platform', 'threads', '-o', path.join(tmp, 'out')], { cwd: root, stdio: 'ignore' });
  const text = fs.readFileSync(path.join(tmp, 'out/threads.txt'), 'utf-8');
  assert.ok(text.replace(/\s/g, '').length > 0, '正文不得为空');
  assert.ok(!text.includes('受平台 500 字限制，已省略 1 个内容块'), '首块不再被整块丢弃');
  fs.rmSync(tmp, { recursive: true, force: true });
});

// A1-7 图例不丢系列：12 系列图例项数==系列数
test('A1-7 图例项数等于系列数（超宽换行不丢系列）', () => {
  const { chartToSVG } = require(path.join(root, 'dist/chart/render.js'));
  const spec = {
    type: 'bar',
    categories: ['A', 'B', 'C'],
    values: Array.from({ length: 12 }, () => [1, 2, 3]),
    series: Array.from({ length: 12 }, (_, i) => ({ name: `系列名称非常长${i}` })),
    options: {},
  };
  const svg = chartToSVG(spec, token, 1000, 600);
  // 每个系列一个色块：legend 段里色块数应等于系列数（rect 后紧跟 text/title）
  const legendRects = (svg.match(/<rect x="[^"]+" y="[^"]+" width="[\d.]+" height="[\d.]+" fill="[^"]+"\/><text/g) || []).length;
  assert.equal(legendRects, 12, '12 个系列应画 12 个图例色块，一个都不丢');
  assert.ok(svg.includes('系列名称非常长11'), '最后一个系列仍出现（未 break 丢失）');
  assert.ok(svg.includes('<title>系列名称非常长11</title>'), '末系列全名保留在 title');
});

// A1-8 未定义脚注引用产出 FN-001 诊断
test('A1-8 未定义脚注引用产出 FN-001，已定义不报', () => {
  const ir = parseMarkdown('正文[^a]，再次引用[^a]，未知引用[^x]。\n\n[^a]: 已定义。\n', 'x.md');
  const diags = ir.diagnostics || [];
  const fn = diags.filter((d) => d.rule === 'FN-001');
  assert.equal(fn.length, 1, '只有 [^x] 报一条');
  assert.match(fn[0].message, /\^x\]/);
  assert.equal(fn[0].severity, 'warning');
  assert.equal(fn[0].blocksExport, false);
});
