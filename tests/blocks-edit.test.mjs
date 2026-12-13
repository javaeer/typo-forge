// 块编辑（v1.4a §26）：插入 / 删除 / 改类型 / 调序
//
// 这一组测试的共同判据只有一条：**没被碰过的字节必须原样保留**。
// 所以断言里大量出现「改完之后其它块还在不在、行数对不对」，
// 而不是只看「结果里有没有新内容」—— 后者在"整篇重排"的实现下也会通过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const {
  MD_BLOCK_SNIPPETS, snippetById, insertAfter, appendSnippet, deleteBlock, retypeBlock, swapBlocks, UndoStack,
} = require('../dist/blocks-edit');

const md = (s) => parseMarkdown(s, 'x.md');
const blocks = (s) => md(s).blocks;

test('插入面板：14 种模板自身都是合法 Markdown，插进去不会立刻报错', () => {
  assert.ok(MD_BLOCK_SNIPPETS.length >= 12, '至少 12 种');
  for (const sn of MD_BLOCK_SNIPPETS) {
    assert.doesNotThrow(() => md(`# 标题\n\n${sn.text}`), `模板 ${sn.id} 解析失败`);
    assert.ok(snippetById(sn.id), `模板 ${sn.id} 查不回来`);
  }
});

test('插入：插在目标块之后，且不与邻块粘成一段', () => {
  const src = '# 标题\n\n第一段。\n\n第二段。\n';
  const bs = blocks(src);
  const out = insertAfter(src, bs[1], snippetById('h2')).markdown;
  assert.ok(out.includes('## 标题'), '新块要在');
  assert.ok(out.includes('第一段。') && out.includes('第二段。'), '原内容不能动');
  // 解析回来必须是「标题 / 段落 / 标题 / 段落」四块，粘一起就会变成两块
  const after = blocks(out);
  assert.equal(after.length, 4);
  assert.equal(after[1].text.includes('<h2>'), false);
});

test('插入：前一个是代码块时，新块不能塞进围栏里面', () => {
  const src = '```js\nconst a = 1;\n```\n\n后一段。\n';
  const bs = blocks(src);
  const out = insertAfter(src, bs[0], snippetById('p')).markdown;
  const after = blocks(out);
  assert.equal(after[0].type, 'code', '代码块还在第一位');
  assert.equal(after[0].text, 'const a = 1;');
  assert.equal(after[1].type, 'paragraph', '新段落紧跟其后，不在代码块里');
});

test('插入：文末追加（没有选中块时的默认路径）', () => {
  const out = appendSnippet('# 标题\n\n正文。', snippetById('divider'));
  assert.ok(/---\s*$/.test(out.markdown));
  assert.equal(blocks(out.markdown).length, 3);
  assert.equal(appendSnippet('', snippetById('p')).markdown.trim(), '一句正文。', '空文档不该以空行开头');
});

test('删除：不留双空行（反复删几次不会让文档被空行填满）', () => {
  const src = '# 标题\n\n一。\n\n二。\n\n三。\n';
  const bs = blocks(src);
  const once = deleteBlock(src, bs[1]);
  assert.ok(!/\n\n\n/.test(once), `不该出现连续两个空行：${JSON.stringify(once)}`);
  assert.ok(!once.includes('一。'));
  // 连删两块之后仍然没有连续空行
  const twice = deleteBlock(once, blocks(once)[1]);
  assert.ok(!/\n\n\n/.test(twice));
  assert.ok(twice.includes('三。'));
});

test('删除：文末块不留尾部空行', () => {
  const src = '# 标题\n\n末段。\n';
  const bs = blocks(src);
  const out = deleteBlock(src, bs[1]);
  assert.equal(out.replace(/\s+$/, ''), '# 标题');
});

test('改类型：正文 → 标题 / 列表 / 引用，内容不丢', () => {
  const src = '这一段有 **加粗** 和链接。\n\n另一段。\n';
  const bs = blocks(src);
  const h = retypeBlock(src, bs[0], 'h2');
  assert.ok(h.startsWith('## 这一段有 **加粗** 和链接。'), `行内标记必须保留：${h}`);
  const ul = retypeBlock(src, bs[0], 'ul');
  assert.ok(ul.startsWith('- 这一段有 **加粗** 和链接。'));
  const q = retypeBlock(src, bs[0], 'quote');
  assert.ok(q.startsWith('> 这一段有 **加粗** 和链接。'));
  // 另一段不受影响
  assert.ok(h.includes('另一段。'));
});

test('改类型：列表 → 正文，列表符号被剥掉', () => {
  const src = '- 甲\n- 乙\n\n尾。\n';
  const bs = blocks(src);
  const out = retypeBlock(src, bs[0], 'paragraph');
  assert.ok(!/^-\s/m.test(out), '不该残留列表符号');
  assert.ok(out.includes('甲') && out.includes('乙'));
  assert.equal(blocks(out)[0].type, 'paragraph');
});

test('改类型：引用内的段落子块，改完仍要带 > 前缀（否则等于把它搬出引用）', () => {
  const src = '> 外层一段\n>\n> | 甲 | 乙 |\n> | --- | --- |\n> | 1 | 2 |\n>\n> 尾段\n';
  const bs = blocks(src);
  const inner = bs[0].children.find((c) => c.type === 'paragraph');
  assert.ok(inner, '前置条件：引用里要有段落子块');
  const out = retypeBlock(src, inner, 'h3');
  assert.ok(out.split('\n').every((l) => l.trim() === '' || l.startsWith('>')), `每行都该带 >：\n${out}`);
  assert.ok(out.includes('> ### 外层一段') || out.includes('> ### 尾段'), `要保留 > 前缀并换壳：\n${out}`);
  // 改完之后仍然是"引用容器 + 子块"，没有被压成一段
  const after = blocks(out);
  assert.equal(after.length, 1);
  assert.ok(after[0].children && after[0].children.length);
});

test('改类型：表格/代码不许改成文字类型（宁可报错，不产出被拍平的残表）', () => {
  const table = '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n';
  assert.throws(() => retypeBlock(table, blocks(table)[0], 'h2'), /表格不能改成文字类型/);
  const code = '```js\nconst a = 1;\n```\n';
  assert.throws(() => retypeBlock(code, blocks(code)[0], 'ul'), /代码块不能改成文字类型/);
  // 容器块同样拒绝：整块改写会把子块压平
  const q = '> 外层\n>\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n';
  assert.throws(() => retypeBlock(q, blocks(q)[0], 'quote'), /子块/);
});

test('调序：交换两块，中间内容不复制也不丢', () => {
  const src = '# 标题\n\n甲段。\n\n中间的表格\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n乙段。\n';
  const bs = blocks(src);
  const head = bs[0];
  const tail = bs[bs.length - 1];
  const out = swapBlocks(src, head, tail);
  const after = blocks(out);
  assert.equal(after.length, bs.length, '块数必须一致（多了说明复制了，少了说明丢了）');
  assert.ok(out.indexOf('乙段。') < out.indexOf('# 标题'), '乙段应排到标题前面');
  assert.ok(out.includes('中间的表格'), '中间块不能被吃掉');
  assert.ok(out.includes('| 1 | 2 |'), '表格行也不能丢');
});

test('调序：同一块交换自己等于不变', () => {
  const src = '# 标题\n\n甲。\n';
  const bs = blocks(src);
  assert.equal(swapBlocks(src, bs[0], bs[0]), src);
});

test('调序：行区间重叠时明确报错，不做静默处理', () => {
  const src = '> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n';
  const bs = blocks(src);
  const container = bs[0];
  const child = container.children[0];
  assert.throws(() => swapBlocks(src, container, child), /重叠/);
});

test('撤销栈：20 步上限，先进先出', () => {
  const st = new UndoStack(3);
  st.push('a'); st.push('b'); st.push('c'); st.push('d');
  assert.equal(st.depth, 3);
  assert.equal(st.undo(), 'd');
  assert.equal(st.undo(), 'c');
  assert.equal(st.undo(), 'b');
  assert.equal(st.undo(), undefined, '取空之后返回 undefined，不抛错也不返回空串');
  const dflt = new UndoStack();
  for (let i = 0; i < 30; i++) dflt.push(String(i));
  assert.equal(dflt.depth, 20);
});
