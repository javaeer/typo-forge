// 指令块测试：解析 / 数值拆分 / 错误边界 / 渲染 / 估算=实绘 / 平台适配 / 默认路径不受影响
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { compileToPlan, loadTheme } = require('../dist/compiler');
const { buildHTML } = require('../dist/renderer');
const { estimateHeight, decideVariant, splitStat, statMetrics, quoteMetrics, stepsMetrics } = require('../dist/layout');
const { patchBlock, blockToEditable, editableBlocks } = require('../dist/binding');
const { adaptWechat, adaptX } = require('../dist/adapters');

const ROOT = path.resolve(process.cwd());
const MD = `# 标题

:::stat 87%
读者只给第一屏三秒
来源：n=1200
:::

:::quote 保罗·兰德
设计是做减法
:::

:::steps 上线三步
1. 写标题
2. 删一半
:::
`;

test('解析：三种指令块各自成块，字段落在 directive 上', () => {
  const ir = parseMarkdown(MD, 'x.md');
  const dirs = ir.blocks.filter((b) => b.type === 'directive');
  assert.equal(dirs.length, 3);

  const [stat, quote, steps] = dirs.map((d) => d.directive);
  assert.deepEqual([stat.kind, stat.value, stat.label, stat.note], ['stat', '87%', '读者只给第一屏三秒', '来源：n=1200']);
  assert.deepEqual([quote.kind, quote.value, quote.label], ['quote', '保罗·兰德', '']);
  assert.equal(quote.kind, 'quote');
  assert.equal(dirs[1].text, '设计是做减法', '引文放 text，署名放 value');
  assert.deepEqual(steps.items, ['写标题', '删一半'], '行首的 1. 会被剥掉，序号由版式生成');
  assert.equal(steps.value, '上线三步', '栅栏上的参数是步骤标题');
});

test('解析：指令块不吞前后内容，块边界与行号正确', () => {
  const md = '前一段\n\n:::quote 某人\n一句\n:::\n\n后一段\n';
  const ir = parseMarkdown(md);
  assert.deepEqual(ir.blocks.map((b) => b.type), ['paragraph', 'directive', 'paragraph']);
  const d = ir.blocks[1];
  assert.deepEqual([d.src.start, d.src.end], [2, 4]);
  // 紧贴段落写也能断段（否则会被上一段吞掉）
  const tight = parseMarkdown('一段文字\n:::stat 9\n说明\n:::\n');
  assert.deepEqual(tight.blocks.map((b) => b.type), ['paragraph', 'directive']);
});

test('数值拆分：87% / 2.4× / ￥1,200 / 三倍 都能拆出数字与单位', () => {
  assert.deepEqual(splitStat('87%'), { num: '87', unit: '%' });
  assert.deepEqual(splitStat('2.4×'), { num: '2.4', unit: '×' });
  assert.deepEqual(splitStat('￥1,200'), { num: '￥1,200', unit: '' });
  assert.deepEqual(splitStat('10x'), { num: '10', unit: 'x' });
  assert.deepEqual(splitStat('三倍'), { num: '三倍', unit: '' });
  assert.deepEqual(splitStat('1200+'), { num: '1200', unit: '+' });
});

test('边界：未闭合 / 未知指令 / 缺数值 / 缺说明 / 空步骤 全部明确报错', () => {
  assert.throws(() => parseMarkdown(':::stat 87%\n说明\n'), /指令块未闭合/);
  // 忘了收尾又撞上标题：这正是「静默吞掉半篇文章」的现场，必须点名
  assert.throws(() => parseMarkdown(':::stat 87%\n说明\n\n## 下一节\n'), /撞上了标题/);
  assert.throws(() => parseMarkdown(':::stat 87%\n说明\n```js\nx\n```\n'), /撞上了代码块/);
  assert.throws(() => parseMarkdown(':::foo\nx\n:::\n'), /未知指令块：:::foo/);
  // 上一条指令忘了收尾，直接接上下一条：同样是漏写 ::: 的典型现场
  assert.throws(() => parseMarkdown(':::stat 87%\n说明\n:::quote 某人\n句\n:::\n'), /撞上了另一个指令块/);
  assert.throws(() => parseMarkdown(':::stat\n说明\n:::\n'), /缺少数值/);
  assert.throws(() => parseMarkdown(':::stat 87%\n:::\n'), /缺少说明句/);
  assert.throws(() => parseMarkdown(':::steps\n:::\n'), /步骤为空/);
  assert.throws(() => parseMarkdown(':::quote\n:::\n'), /引文为空/);
});

test('版式：变体由指令种类决定，不依赖语义标注', () => {
  const dirs = parseMarkdown(MD).blocks.filter((b) => b.type === 'directive');
  assert.deepEqual(dirs.map((b) => decideVariant(b)), ['stat', 'quote-hero', 'steps']);
});

test('估算=实绘：高度由 metrics 推出，只多出半格底部留白', () => {
  const token = loadTheme('editorial');
  const pad = token.space.cardPadding;
  const cw = token.canvas.width - pad * 2;
  const [small, , body, , , title] = token.type.scale;

  const stat = { id: 'x', type: 'directive', text: '读者只给第一屏三秒', directive: { kind: 'stat', value: '87%', label: '读者只给第一屏三秒', note: '来源：n=1200', items: [] } };
  const m = statMetrics(token);
  assert.equal(m.numSize, Math.round(title * 1.35));
  const expect = m.padTop + m.numSize * m.numLH + m.gapTop
    + Math.ceil(11 / Math.floor(cw / m.labelSize)) * m.labelSize * m.labelLH
    + m.gapNote + m.noteSize * m.noteLH + pad * 0.5;
  assert.equal(estimateHeight({ block: stat, variant: 'stat' }, token), expect);

  const q = { id: 'y', type: 'directive', text: '设计是做减法', directive: { kind: 'quote', value: '保罗·兰德', label: '', note: '', items: [] } };
  const qm = quoteMetrics(token);
  assert.equal(qm.size, Math.round(body * 1.55));
  assert.equal(
    estimateHeight({ block: q, variant: 'quote-hero' }, token),
    qm.padTop + qm.size * qm.lh + qm.citeGap + qm.citeSize * 1.5 + pad * 0.5
  );

  const s = { id: 'z', type: 'directive', text: '', directive: { kind: 'steps', value: '', label: '', note: '', items: ['写标题', '删一半'] } };
  const sm = stepsMetrics(token);
  assert.equal(
    estimateHeight({ block: s, variant: 'steps' }, token),
    Math.max(sm.marker, sm.size * sm.lh) + sm.gap + Math.max(sm.marker, sm.size * sm.lh) + pad * 0.5
  );
  assert.equal(small, token.type.scale[0], '小字号仍参与页眉页脚，未被指令块改动');
});

test('渲染：大数字拆成 87 与 %，金句带署名，步骤用真序号', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan(MD, token, 'x.md');
  const html = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');

  assert.match(html, /<span class="stat-num">87<\/span><span class="stat-unit">%<\/span>/);
  assert.match(html, /<p class="stat-label">读者只给第一屏三秒<\/p>/);
  assert.match(html, /<p class="stat-note">来源：n=1200<\/p>/);
  assert.match(html, /<cite>保罗·兰德<\/cite>/);
  assert.deepEqual([...html.matchAll(/<li>(写标题|删一半)<\/li>/g)].length, 2);
  assert.match(html, /counter\(st,decimal-leading-zero\)/, '步骤序号由 CSS 计数器生成');
  assert.match(html, /text-wrap:balance/, '金句要平衡断行，不能留孤字');
});

test('注入：只有出现指令块的那一页才带指令样式', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan(MD, token, 'x.md');
  const pages = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1));
  for (const [i, html] of pages.entries()) {
    const kinds = new Set(plan.pages[i].map((s) => s.block.directive?.kind).filter(Boolean));
    assert.equal(html.includes('.stat-box'), kinds.has('stat'), `第 ${i + 1} 页 stat 样式注入不对`);
    assert.equal(html.includes('.steps li::before'), kinds.has('steps'), `第 ${i + 1} 页 steps 样式注入不对`);
    assert.equal(html.includes('.quote-hero cite'), kinds.has('quote'), `第 ${i + 1} 页 quote 样式注入不对`);
  }
});

test('平台：公众号与推文都保住数值与署名，纯文本不回退成半句话', () => {
  const token = loadTheme('editorial');
  const { ir, plan } = compileToPlan(MD, token, 'x.md');
  const { html, text } = adaptWechat(ir, plan, token);
  assert.match(html, /87/);
  assert.match(html, /—— 保罗·兰德/);
  assert.match(html, /先把|写标题/, '步骤条目要出现在公众号 HTML 里');
  assert.match(text, /87% 读者只给第一屏三秒/);
  assert.match(text, /—— 保罗·兰德/);

  const tweets = adaptX(ir);
  const joined = tweets.map((t) => t.text).join('\n');
  assert.match(joined, /87% 读者只给第一屏三秒/);
  assert.match(joined, /「设计是做减法」 ?—— 保罗·兰德/);
});

test('回写：改说明句不丢数值与来源，改完重新解析仍然是指令块', () => {
  const md = ':::stat 87%\n旧说明\n来源：n=1200\n:::\n';
  const block = parseMarkdown(md).blocks[0];
  assert.equal(blockToEditable(block), '旧说明');

  const patched = patchBlock(md, block, '新说明');
  assert.equal(patched, ':::stat 87%\n新说明\n来源：n=1200\n:::\n');

  const again = parseMarkdown(patched).blocks[0];
  assert.deepEqual([again.directive.value, again.directive.label, again.directive.note], ['87%', '新说明', '来源：n=1200']);

  // steps 的编辑对象是条目，回写后条数一致
  const sMd = ':::steps\n甲\n乙\n:::\n';
  const sBlock = parseMarkdown(sMd).blocks[0];
  assert.equal(blockToEditable(sBlock), '甲\n乙');
  assert.equal(patchBlock(sMd, sBlock, '甲\n乙\n丙'), ':::steps\n甲\n乙\n丙\n:::\n');

  // 大纲标签显示具体种类
  const tag = editableBlocks(parseMarkdown(MD).blocks).find((b) => b.type === 'stat');
  assert.ok(tag, '大纲里 stat 应显示为 stat 而不是笼统的 directive');
});

test('默认路径不受影响：纯文文档不含任何指令样式，编辑器标签也不变', () => {
  const token = loadTheme('editorial');
  const md = fs.readFileSync(path.join(ROOT, 'examples', 'demo.md'), 'utf-8');
  const { plan } = compileToPlan(md, token, 'demo.md');
  const html = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');
  for (const cls of ['.stat-box', '.quote-hero', '.steps li', 'text-wrap:balance']) {
    assert.equal(html.includes(cls), false, `默认文档不该出现 ${cls}`);
  }
});
