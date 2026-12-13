// 富文本粘贴（v1.4b §26.4）：text/html → Markdown
//
// 两条验收：
//   ① 结构保真（一份真实的 Word 文档：10 段、2 列表、1 表格、若干加粗链接）
//   ② 转出来的 md 必须能被本引擎 parse 且渲染 —— 否则"粘进来就报错"比不粘更糟
//
// 另有两处坑（§26.4 的 26-a / 26-b）各有专门断言：
//   Word 的几百层 <span style> 套娃、以及 &nbsp; / 零宽字符的污染。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { htmlToMd, htmlToMdSource, KEEP_TAGS } = require('../dist/html2md');
const { parseMarkdown } = require('../dist/parser');
const { compileToPlan, loadTheme } = require('../dist/compiler');

// 一份贴近真实 Word 复制结果的样本：套娃 span / o:p / 条件注释 / 空段落全都有
const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta charset="utf-8"><style>p.MsoNormal{margin:0}</style>
<title>文档</title></head>
<body>
<!--StartFragment-->
<h1><span style='font-size:22.0pt;font-family:宋体'>一、本周进展<o:p></o:p></span></h1>
<p class=MsoNormal><span style='font-family:宋体'>字体已内嵌，换机器不再掉字。<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>分页器加了溢出保护，长表格不再压到页脚。<o:p></o:p></span></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoNormal><span style='font-family:宋体'>详见<a href="https://example.com/doc">这份文档</a>，重点是<b>第三页</b>。<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>第二段正文，带<i>斜体</i>和一个<code>inline</code>。<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>第三段正文。\u200b<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>第四段正文。<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>第五段正文。<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:宋体'>第六段正文。<o:p></o:p></span></p>
<ul type=disc>
 <li class=MsoNormal><span style='font-family:宋体'>待办一<o:p></o:p></span></li>
 <li class=MsoNormal><span style='font-family:宋体'>待办二<ul><li>子项</li></ul><o:p></o:p></span></li>
</ul>
<ol start=1>
 <li class=MsoNormal>步骤一</li>
 <li class=MsoNormal>步骤二</li>
</ol>
<table border=1>
 <tr><th>项目</th><th>数值</th></tr>
 <tr><td>留存</td><td>87%</td></tr>
 <tr><td>复购</td><td>41%</td></tr>
</table>
<!--EndFragment-->
</body></html>`;

// ---------- 坑 26-a：去样式化 ----------

test('坑 26-a：Word 的 span/o:p/style 套娃被剥掉，不留空段落', () => {
  const out = htmlToMd(WORD);
  assert.ok(!out.includes('<span'), '不能残留 span');
  assert.ok(!out.includes('MsoNormal'), '不能残留 Word 的类名');
  assert.ok(!out.includes('<o:p'), '不能残留 o:p');
  assert.ok(!/\n{3,}/.test(out), '不能出现连续两个以上空行');
  assert.ok(!out.includes('&nbsp;'), 'nbsp 要被清掉');
});

test('坑 26-b：零宽字符与 BOM 不污染正文', () => {
  const out = htmlToMd('<p>正常\u200b文字\ufeff。</p>');
  assert.equal(out, '正常文字。\n');
});

// ---------- 结构保真 ----------

test('结构：标题层级、段落、列表、表格、行内标记全部到位', () => {
  const out = htmlToMd(WORD);
  assert.match(out, /^# 一、本周进展$/m, '标题');
  assert.match(out, /字体已内嵌/, '段落');
  assert.match(out, /\[这份文档\]\(https:\/\/example\.com\/doc\)/, '链接');
  assert.match(out, /\*\*第三页\*\*/, '加粗');
  assert.match(out, /\*斜体\*/, '斜体');
  assert.match(out, /`inline`/, '行内码');
  assert.match(out, /^- 待办一$/m, '无序列表');
  assert.match(out, /^ {2}- 子项$/m, '嵌套列表');
  assert.match(out, /^1\. 步骤一$/m, '有序列表');
  assert.match(out, /^\| 项目 \| 数值 \|$/m, '表头');
  assert.match(out, /^\| --- \| --- \|$/m, '分隔行');
  assert.match(out, /^\| 留存 \| 87% \|$/m, '数据行');
});

test('结构保真 ≥ 90%：10 段正文一段不丢', () => {
  const out = htmlToMd(WORD);
  const paras = ['字体已内嵌', '分页器加了', '详见', '第二段正文', '第三段正文', '第四段正文', '第五段正文', '第六段正文'];
  const kept = paras.filter((p) => out.includes(p)).length;
  assert.equal(kept, paras.length, `缺少段落：${paras.filter((p) => !out.includes(p))}`);
});

test('转出来的 md 能被本引擎解析并渲染（否则"粘进来就报错"）', () => {
  const out = htmlToMd(WORD);
  assert.doesNotThrow(() => parseMarkdown(out, 'paste.md'));
  const { plan } = compileToPlan(out, loadTheme('editorial'), 'paste.md');
  assert.ok(plan.pages.length >= 1);
});

// ---------- 边界 ----------

test('空输入与纯空白：返回空串，不产生空块', () => {
  assert.equal(htmlToMd(''), '');
  assert.equal(htmlToMd('   \n\t '), '');
  assert.equal(htmlToMd('<p></p><p>  </p>'), '');
});

test('列表：任务列表的勾选态还原成 [x] / [ ]', () => {
  const out = htmlToMd('<ul><li><input type="checkbox" checked>已做</li><li><input type="checkbox">没做</li></ul>');
  assert.match(out, /^- \[x\] 已做$/m);
  assert.match(out, /^- \[ \] 没做$/m);
});

test('表格：单元格里的换行被压成空格（管道语法容不下换行）', () => {
  const out = htmlToMd('<table><tr><td>甲<br>乙</td><td>丙</td></tr><tr><td>1</td><td>2</td></tr></table>');
  assert.match(out, /^\| 甲 乙 \| 丙 \|$/m);
});

test('表格：单元格里的竖线被转义，不会把表格撑破', () => {
  const out = htmlToMd('<table><tr><td>a|b</td></tr><tr><td>1</td></tr></table>');
  assert.match(out, /a\\\|b/);
  assert.doesNotThrow(() => parseMarkdown(out, 'x.md'));
});

test('图片：src 与 alt 都保留（顺序颠倒的写法也认）', () => {
  assert.equal(htmlToMd('<p><img alt="图注" src="./a.png"></p>'), '![图注](./a.png)\n');
  assert.equal(htmlToMd('<p><img src="./a.png" alt="图注"></p>'), '![图注](./a.png)\n');
});

test('引用块：每行都带 >，多段之间用 > 空行', () => {
  const out = htmlToMd('<blockquote><p>第一段</p><p>第二段</p></blockquote>');
  assert.match(out, /^> 第一段$/m);
  assert.match(out, /^> 第二段$/m);
  assert.match(out, /^>$/m);
});

test('代码块：pre 内的标签被当文本，不解析成结构', () => {
  const out = htmlToMd('<pre>const a = 1;\nfoo();</pre>');
  assert.match(out, /^```$/m);
  assert.match(out, /const a = 1;/);
});

test('注入前端的源码与后端是同一份实现（不会出现"测试绿、粘贴坏"）', () => {
  const src = htmlToMdSource();
  // 关键函数都在注入串里
  for (const fn of ['decodeEntities', 'destyle', 'convertBlocks', 'convertTable', 'convertList', 'takeBalanced', 'tidy', 'htmlToMd']) {
    assert.ok(src.includes(`function ${fn}`), `注入串缺 ${fn}`);
  }
  assert.ok(src.includes('const KEEP ='), '白名单常量要一起注入');
  // 沙箱里执行一遍，输出必须与后端一致
  const vm = require('node:vm');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src + ';this.run = htmlToMd;', ctx);
  assert.equal(ctx.run(WORD), htmlToMd(WORD));
});

test('白名单只留语义标签（结构标签不会混进来被当内容）', () => {
  assert.ok(KEEP_TAGS.test('strong'));
  assert.ok(KEEP_TAGS.test('td'));
  assert.ok(!KEEP_TAGS.test('span'));
  assert.ok(!KEEP_TAGS.test('font'));
});
