// Markdown 语法覆盖测试：行内 / 块级 / 表格 / 嵌套 / 回写
// 这组测试的每一条都对应一个「v0.9 之前根本做不到」的语法点，
// 加进来的顺序就是当初拿标准语法逐条打靶、看哪条坏了的顺序（施工图 §15）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('../dist/parser');
const { renderInline } = require('../dist/inline');
const { compileToPlan, loadTheme } = require('../dist/compiler');
const { buildHTML } = require('../dist/renderer');
const { patchBlock, blockToEditable } = require('../dist/binding');
const { adaptWechat } = require('../dist/adapters');

const md = (s) => parseMarkdown(s, 'x.md');
const one = (s) => md(s).blocks[0];
const inline = (s) => renderInline(s);

// ---------- 行内 ----------

test('行内：粗 / 斜 / 粗斜 / 删除线，四种强调各就各位', () => {
  assert.equal(inline('这 **很粗**'), '这 <strong>很粗</strong>');
  assert.equal(inline('这 *很斜*'), '这 <em>很斜</em>');
  assert.equal(inline('这 _很斜_'), '这 <em>很斜</em>');
  assert.equal(inline('这 ***又粗又斜***'), '这 <strong><em>又粗又斜</em></strong>');
  assert.equal(inline('这 ~~删掉~~'), '这 <del>删掉</del>');
});

test('行内：snake_case 不能被当成斜体（下划线的词内边界）', () => {
  assert.equal(inline('变量 snake_case_name 不变'), '变量 snake_case_name 不变');
  // CommonMark 的 intraword 规则：词内的 __ 与 _ 都不构成强调
  assert.equal(inline('foo__bar__baz'), 'foo__bar__baz');
  assert.equal(inline('前缀 __真粗__ 后缀'), '前缀 <strong>真粗</strong> 后缀');
  assert.equal(inline('_x_ 是斜体'), '<em>x</em> 是斜体');
});

test('行内：代码优先级最高，里面的星号不许变粗体', () => {
  assert.equal(inline('取 `**a**` 两字'), '取 <code class="inline">**a**</code> 两字');
  // 行内代码必须是 .inline：否则 code 的样式选择器一条都命中不了（v0.9 修的老 bug）
  assert.match(inline('`x`'), /class="inline"/);
});

test('行内：双反引号能包住单个反引号', () => {
  assert.equal(inline('写 `` ` `` 表示反引号'), '写 <code class="inline">`</code> 表示反引号');
});

test('行内：链接 / 带标题的链接 / 链接文字里有强调 / autolink', () => {
  assert.equal(inline('[官网](https://a.com)'), '<a href="https://a.com">官网</a>');
  assert.equal(inline('[官网](https://a.com "去这里")'), '<a href="https://a.com" title="去这里">官网</a>');
  assert.equal(inline('[**粗**字](u)'), '<a href="u"><strong>粗</strong>字</a>');
  assert.equal(inline('<https://b.com>'), '<a href="https://b.com">https://b.com</a>');
  // 方括号嵌套不能被右括号提前截断
  assert.equal(inline('[外层 [内层] 文本](u)'), '<a href="u">外层 [内层] 文本</a>');
});

test('行内：反斜杠转义，\\* 就是星号本身', () => {
  assert.equal(inline('价格 \\*100\\* 元'), '价格 *100* 元');
  // 反引号优先级高于反斜杠：\\` 在标准里仍是 code span，字面反引号要写成 \\`\\`
  assert.equal(inline('\\*不是斜体\\*'), '*不是斜体*');
});

test('行内：已有实体不二次转义（AT&amp;T 不能变 AT&amp;amp;T）', () => {
  assert.equal(inline('AT&amp;T 与 &lt;tag&gt;'), 'AT&amp;T 与 &lt;tag&gt;');
  assert.equal(inline('a < b & c'), 'a &lt; b &amp; c');
});

test('行内：裸 HTML 一律转义，不给注入留口子', () => {
  assert.equal(inline('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('行内图：写成 data-src 占位，等编译期换成 data URI', () => {
  assert.equal(
    inline('![图标](a.png)'),
    '<img class="inline-img" data-src="a.png" src="a.png" alt="图标">',
  );
});

// ---------- 块级 ----------

test('段落：软换行按语言拼接 —— 中文直连、拉丁补空格', () => {
  // 以前 join('') 会把 hello/world 粘成 helloworld，这是硬伤不是风格
  assert.equal(one('hello\nworld').text, 'hello world');
  assert.equal(one('第一行\n第二行').text, '第一行第二行');
  // 中英之间必须有空格：否则「中文English」粘成一坨，比不换行还难看
  assert.equal(one('中文\nEnglish').text, '中文 English');
  assert.equal(one('English\n中文').text, 'English 中文');
});

test('段落：行尾两空格 / 反斜杠 = 硬换行 → <br>', () => {
  assert.match(one('第一行  \n第二行').text, /<br>/);
  assert.match(one('第一行\\\n第二行').text, /<br>/);
});

test('标题：ATX 六种 + 收尾井号 + 井号后必须有空格', () => {
  assert.equal(one('### 三级').level, 3);
  assert.equal(one('### 三级 ###').text, '三级');
  assert.equal(one('#没有空格').type, 'paragraph');
});

test('标题：Setext 下划线风格（=== / ---），且不能与水平线混淆', () => {
  const a = md('一级标题\n===\n\n正文');
  assert.equal(a.blocks[0].type, 'heading');
  assert.equal(a.blocks[0].level, 1);
  const b = md('二级标题\n---\n\n正文');
  assert.equal(b.blocks[0].type, 'heading');
  assert.equal(b.blocks[0].level, 2);
  // 空行之后的 --- 才是水平线
  const c = md('正文\n\n---\n\n又一段');
  assert.equal(c.blocks[1].type, 'divider');
});

test('水平线：--- / *** / ___ 与带空格的写法都算', () => {
  for (const s of ['---', '***', '___', '* * *', '- - -']) {
    assert.equal(one(s).type, 'divider', `${s} 应是分隔线`);
  }
});

test('代码块：``` 与 ~~~ 都认，围栏长度可加减，语言保留', () => {
  assert.equal(one('```js\nconst a=1;\n```').text, 'const a=1;');
  assert.equal(one('~~~js\nconst a=1;\n~~~').text, 'const a=1;');
  assert.equal(one('~~~js\nconst a=1;\n~~~').lang, 'js');
  // 四个反引号可以包住三个反引号
  assert.equal(one('````\n```\n````').text, '```');
});

test('代码块：```chart line 的类型不能被切掉（否则折线图静默变柱状）', () => {
  const b = one('```chart line\ntitle=营收\n月,值\n1月,10\n2月,20\n```');
  assert.equal(b.type, 'chart');
  assert.equal(b.chart.type, 'line');
});

test('代码块：4 空格缩进也能当代码块', () => {
  assert.equal(one('    缩进代码\n    第二行').type, 'code');
});

test('引用：多段不粘连，嵌套不残留 &gt;，整段是列表就按列表出', () => {
  const a = md('> 第一段\n>\n> 第二段');
  assert.equal(a.blocks[0].type, 'quote');
  assert.equal(a.blocks[0].text.split('\n').length, 2);

  const b = md('> 外层\n> > 内层');
  assert.equal(b.blocks[0].type, 'quote');
  assert.ok(!b.blocks[0].text.includes('&gt;'), '嵌套引用不能把 > 原样印出来');

  const c = md('> - 甲\n> - 乙');
  assert.equal(c.blocks[0].type, 'list');
  assert.equal(c.blocks[0].items.length, 2);
});

test('列表：无序 - * + 与有序 1. 1) 都认', () => {
  assert.equal(one('- 甲\n- 乙').items.length, 2);
  assert.equal(one('* 甲\n* 乙').items.length, 2);
  assert.equal(one('+ 甲\n+ 乙').items.length, 2);
  const ord = one('1. 甲\n2. 乙');
  assert.equal(ord.ordered, true);
  assert.equal(ord.items.length, 2);
  assert.equal(one('1) 甲\n2) 乙').ordered, true);
});

test('列表：嵌套记进 listTree 的 depth，父级条目不被子级顶掉', () => {
  const b = one('- 一级\n  - 二级\n  - 二级B\n- 一级B');
  assert.deepEqual(b.listTree.map((t) => t.depth), [0, 1, 1, 0]);
  assert.deepEqual(b.listTree.map((t) => t.text), ['一级', '二级', '二级B', '一级B']);
  // 4 空格缩进也是子级
  assert.deepEqual(one('- 一\n    - 二').listTree.map((t) => t.depth), [0, 1]);
});

test('列表：续行拼回上一项，不再把「- 下一项」吞成正文', () => {
  const b = one('- 第一行\n  接着写第二行\n- 下一项');
  assert.equal(b.listTree.length, 2);
  assert.match(b.listTree[0].text, /第一行.*接着写第二行/);
  assert.equal(b.listTree[1].text, '下一项');
});

test('列表：任务列表记勾选态，方括号不残留', () => {
  const b = one('- [ ] 待办\n- [x] 已做');
  assert.equal(b.listTree[0].checked, false);
  assert.equal(b.listTree[1].checked, true);
  assert.equal(b.listTree[0].text, '待办');
  assert.equal(b.listTree[1].text, '已做');
});

test('表格：GFM 表头 + 对齐 + 单元格行内语法', () => {
  const b = one('| 指标 | 数值 |\n|:---|---:|\n| 留存 | **87%** |\n| 时长 | 3.2 |');
  assert.equal(b.type, 'table');
  assert.deepEqual(b.table.head, ['指标', '数值']);
  assert.deepEqual(b.table.align, ['left', 'right']);
  assert.equal(b.table.rows.length, 2);
  assert.equal(b.table.rows[0][1], '<strong>87%</strong>');
});

test('表格：列数不齐时补齐，不因为少一个竖线就退化成段落', () => {
  const b = one('| a | b | c |\n|---|---|---|\n| 1 | 2 |');
  assert.equal(b.type, 'table');
  assert.deepEqual(b.table.rows[0], ['1', '2', '']);
});

test('表格：只是带竖线的普通段落，不许误判', () => {
  assert.equal(one('a | b 只是文字\n不是表格').type, 'paragraph');
});

// ---------- 渲染 ----------

test('渲染：表格出真 table，对齐进 style', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('| 指标 | 数值 |\n|:---|---:|\n| 留存 | 87% |', token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /table-slot/);
  assert.match(html, /<th style="text-align:left">指标<\/th>/);
  assert.match(html, /<td style="text-align:right">87%<\/td>/);
  assert.match(html, /\.table-slot table/);
});

test('渲染：嵌套列表出嵌套 ol，子级序号重新从 01 数起', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('1. 一\n   1. 一之一\n   1. 一之二\n1. 二', token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /<ol class="num-list"><li>一<ol class="num-list">/);
  // 计数器靠新的 <ol> 边界重置，这是不用「扁平缩进」方案的原因
  assert.equal((html.match(/<ol class="num-list">/g) || []).length, 2);
});

test('渲染：任务列表出勾选字符', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('- [x] 已做\n- [ ] 待办', token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /☑/);
  assert.match(html, /☐/);
});

test('注入：没有新元素的文档不带表格/链接/删除线样式（字节零变化）', () => {
  const token = loadTheme('editorial');
  const plain = buildHTML(compileToPlan('# 标题\n\n纯段落。', token, 'x.md').plan.pages[0], token, 1, 1, 1);
  assert.ok(!plain.includes('.table-slot'), '纯文不该带表格样式');
  assert.ok(!plain.includes('.content a'), '纯文不该带链接样式');
  assert.ok(!plain.includes('.content del'), '纯文不该带删除线样式');
});

test('注入：表格不进正文页时，那一页不带表格样式', () => {
  const token = loadTheme('editorial');
  const long = ['# 标题', ''];
  for (let i = 0; i < 40; i++) long.push(`第 ${i} 段正文，写点够长的内容让分页发生。`);
  long.push('', '| a | b |', '|---|---|', '| 1 | 2 |');
  const { plan } = compileToPlan(long.join('\n'), token, 'x.md');
  const hasTable = (i) => plan.pages[i].some((s) => s.variant === 'table');
  plan.pages.forEach((p, i) => {
    const html = buildHTML(p, token, i + 1, plan.pages.length, 1);
    assert.equal(html.includes('.table-slot'), hasTable(i), `第 ${i + 1} 页表格样式注入不对`);
  });
});

// ---------- 平台与回写 ----------

test('公众号：表格内联化，列表嵌套保留，纯文本表格按行列还原', () => {
  const token = loadTheme('editorial');
  const src = '| 指标 | 值 |\n|---|---|\n| 留存 | 87% |\n\n- 一\n  - 二';
  const { ir, plan } = compileToPlan(src, token, 'x.md');
  const { html, text } = adaptWechat(ir, plan, token);
  assert.match(html, /<table style=/);
  assert.match(html, /<th style="/);
  assert.match(text, /留存 \| 87%/, '纯文本应保住行列关系');
  assert.match(html, /<ul style="padding-left:24px;">/);
});

test('回写：改列表条目后，嵌套层级与勾选态都不丢', () => {
  const src = '- 一级\n  - 二级\n- 一级B';
  const ir = md(src);
  const b = ir.blocks[0];
  assert.match(blockToEditable(b), /^ {2}二级/m);
  const out = patchBlock(src, b, '一级\n  二级改\n一级B');
  assert.match(out, / {2}- 二级改/);
});

test('回写：表格编辑后按列宽重排，不改内容', () => {
  const src = '| a | b |\n|---|---|\n| 1 | 2 |';
  const ir = md(src);
  const b = ir.blocks[0];
  const out = patchBlock(src, b, '指标 | 数值\n留存 | 87%');
  assert.match(out, /\|\s*指标\s*\|\s*数值\s*\|/);
  assert.match(out, /\|\s*留存\s*\|\s*87%\s*\|/);
  // 中文按 2 列宽算，分离线与表头宽度必须一致（否则等宽字体下竖线是歪的）
  // 中文占 2 列，所以要比「显示宽度」而不是字符数
  const dw = (t) => [...t].reduce((n, ch) => n + (/[\u2e80-\ua4cf\uff00-\uff60]/.test(ch) ? 2 : 1), 0);
  const [head, sep, row] = out.split('\n');
  assert.equal(dw(sep), dw(head), '分隔行与表头等宽');
  assert.equal(dw(row), dw(head), '数据行与表头等宽');
  // 重排后的内容能再解析回同一张表
  const again = md(out).blocks[0];
  assert.equal(again.type, 'table');
  assert.deepEqual(again.table.head, ['指标', '数值']);
});

test('回写：引用多段保持 > 空行，不粘连', () => {
  const src = '> 甲\n>\n> 乙';
  const ir = md(src);
  const b = ir.blocks[0];
  const out = patchBlock(src, b, '甲\n\n乙');
  assert.equal(out, '> 甲\n>\n> 乙');
});

// ---------- 跨页拆分 ----------

test('跨页：长列表按项拆开，续页序号接着数，切点不落在子项上', () => {
  const token = loadTheme('editorial');
  const { splitBlock } = require('../dist/layout');
  const src = '1. 甲\n   1. 甲一\n   1. 甲二\n2. 乙\n   1. 乙一\n3. 丙\n4. 丁';
  const b = parseMarkdown(src).blocks[0];
  const parts = splitBlock(b, token, 300);
  assert.ok(parts, '应能拆开');
  assert.equal(parts.head.listTree.length + parts.tail.listTree.length, b.listTree.length, '不许丢项');
  // 切点必须是父项：尾块的第一项 depth 归零后才有父项
  assert.equal(parts.tail.listTree[0].depth, 0);
  // A1-2：有序列表续号按「顶层项数」递增，子项不占号。
  // head 含几个顶层项（depth===最小 depth），续页就从 1+该数 开始。
  const topDepth = Math.min(...parts.head.listTree.map((t) => t.depth));
  const topCount = parts.head.listTree.filter((t) => t.depth === topDepth).length;
  assert.equal(parts.tail.listStart, 1 + topCount, '续页序号按顶层项接着数（子项不占号）');
  // 拆出来的两块重新解析后内容一字不差
  const re = (tree) => tree.map((t) => `${'  '.repeat(t.depth)}- ${t.text}`).join('\n');
  assert.equal(re(parts.head.listTree) + '\n' + re(parts.tail.listTree), re(b.listTree));
});

test('跨页：序号续排靠 counter-reset，不是 HTML 的 start（CSS 计数器不认它）', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('1. 甲\n   1. 甲一\n2. 乙\n   1. 乙一\n3. 丙\n4. 丁', token, 'x.md');
  const html = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');
  // 拆分没发生时不该出现 counter-reset 覆盖
  if (!html.includes('counter-reset:n ')) return;
  assert.match(html, /style="counter-reset:n \d+"/);
});

test('跨页：列表不会拆到只剩一项在另一页', () => {
  const token = loadTheme('editorial');
  const { splitBlock } = require('../dist/layout');
  const b = parseMarkdown('1. 甲\n2. 乙\n3. 丙\n4. 丁').blocks[0];
  for (const room of [80, 150, 220, 300, 400]) {
    const parts = splitBlock(b, token, room);
    if (!parts) continue;
    assert.ok(parts.head.listTree.length >= 2, `room=${room} 前段太少`);
    assert.ok(parts.tail.listTree.length >= 2, `room=${room} 后段太少`);
  }
});

test('跨页：表格拆开后，续页重复表头', () => {
  const token = loadTheme('editorial');
  const { splitBlock } = require('../dist/layout');
  const rows = Array.from({ length: 8 }, (_, i) => `| 行${i} | 值${i} |`).join('\n');
  const b = parseMarkdown(`| 名 | 值 |\n|---|---|\n${rows}`).blocks[0];
  const parts = splitBlock(b, token, 400);
  assert.ok(parts, '应能拆开');
  assert.deepEqual(parts.head.table.head, ['名', '值']);
  assert.deepEqual(parts.tail.table.head, ['名', '值'], '续页必须有表头');
  assert.equal(
    parts.head.table.rows.length + parts.tail.table.rows.length,
    b.table.rows.length,
    '不许丢行',
  );
});

// ---------- 裸 URL 自动链接（v1.2 §24 批次 A）----------

test('裸 URL 自动链接：正文里的 http(s) 变成 <a>', () => {
  assert.equal(
    inline('访问 https://example.com 看看'),
    '访问 <a href="https://example.com">https://example.com</a> 看看',
  );
});

test('裸 URL 不会吃掉句末标点', () => {
  // 中文句号和西文句点都算句子的一部分，不属于 URL
  assert.equal(
    inline('详见 https://example.com/a?b=1。'),
    '详见 <a href="https://example.com/a?b=1">https://example.com/a?b=1</a>。',
  );
  assert.equal(
    inline('see https://example.com.'),
    'see <a href="https://example.com">https://example.com</a>.',
  );
});

test('裸 URL 不改行内代码里的内容（坑 24-a 的顺序依赖）', () => {
  assert.equal(inline('`https://x.com` 不转'), '<code class="inline">https://x.com</code> 不转');
});

test('裸 URL 不破坏已有的链接语法', () => {
  // [文字](url) 在裸 URL 规则之前就被摘成占位符，不会被二次处理
  assert.equal(inline('[文字](https://a.com) 后面'), '<a href="https://a.com">文字</a> 后面');
  // <https://y.com> 走的是 autolink 分支，也不能被再包一层
  assert.equal(inline('<https://y.com>'), '<a href="https://y.com">https://y.com</a>');
  // 链接文字里再出现 URL 不该变成嵌套 <a>
  assert.equal(inline('[https://a.com](https://b.com)'), '<a href="https://b.com">https://a.com</a>');
});

test('裸 URL 与强调共存：**https://x** 里强调符不被 URL 吞掉', () => {
  assert.equal(
    inline('**https://x.com**'),
    '<strong><a href="https://x.com">https://x.com</a></strong>',
  );
});

test('裸 URL 保留下划线与路径，不保留括号', () => {
  assert.equal(
    inline('http://localhost:3000/path_1'),
    '<a href="http://localhost:3000/path_1">http://localhost:3000/path_1</a>',
  );
  assert.equal(inline('(https://x.com)'), '(<a href="https://x.com">https://x.com</a>)');
});

test('排版层：裸 URL 在卡片上真的可点（.content a 样式按需注入）', () => {
  const token = loadTheme('editorial');
  const { plan } = compileToPlan('看这个 https://example.com 挺好', token, 'x.md');
  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /<a href="https:\/\/example\.com">/);
  assert.match(html, /\.content a \{/);
});
