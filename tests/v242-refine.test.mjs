// v2.4.2 内容细化：① 行首加粗标签保留换行（两个 **…** 并列不再粘成一行）
// ② frontmatter.footer 驱动页脚（优先级与其它绑定一致）
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../dist/parser.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { applyDocumentChrome } from '../dist/document-chrome.js';
import { applyOverrides } from '../dist/design/override.js';
import { buildHTML } from '../dist/renderer/html.js';
import { createStudioServer } from '../dist/studio.js';

const t = loadTheme('editorial');
const one = (s) => parseMarkdown(s, 'x.md').blocks[0];

test('v242-1 两个 **标签** 并列：源码换行即视觉换行', () => {
  const b = one('**时令条**：腊月下句 · 备年食\n**章眉**：会宁剪纸 · 国家级非遗');
  assert.equal(
    b.text,
    '<strong>时令条</strong>：腊月下句 · 备年食<br><strong>章眉</strong>：会宁剪纸 · 国家级非遗',
  );
  // 独占一行的加粗小标题，后面接正文也要断开
  assert.equal(one('**小标题**\n正文接在后面').text, '<strong>小标题</strong><br>正文接在后面');
  // 普通的软换行语义不变（中文直连）
  assert.equal(one('第一行\n第二行').text, '第一行第二行');
  // 行中加粗不在行首：不触发换行
  assert.equal(one('前缀 **粗体** 后文\n下一行').text, '前缀 <strong>粗体</strong> 后文下一行');
  // 行尾两空格的硬换行仍生效，且不因换行多出前导空格
  assert.equal(one('第一行  \n**第二行**').text, '第一行<br><strong>第二行</strong>');
});

test('v242-2 引用块里的加粗题首保留换行（两个 **…** 不再并列）', () => {
  const q = parseMarkdown('> **【图1｜段后配图】**\n> 画面：刚出笼的花馍冒着热气。\n> 图注：花馍点红。', 'x.md').blocks[0];
  assert.equal(q.type, 'quote');
  assert.ok(q.text.includes('<strong>【图1｜段后配图】</strong><br>画面：'), q.text);
  const { plan, token } = compileToPlan('> **【图1｜段后配图】**\n> 画面：刚出笼的花馍冒着热气。\n> 图注：花馍点红。', t);
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.ok(html.includes('<strong>【图1｜段后配图】</strong><br>画面：'), '渲染后题首与正文分行');
});

test('v242-3 frontmatter.footer 驱动页脚，优先级 显式覆盖 > frontmatter > 主题默认', () => {
  const md = '---\ntitle: "甲"\nseries: "会宁人的年"\nchapter: "第七章"\nfooter: "会宁人的年 · 第七期"\n---\n\n# 标题\n\n正文\n';
  const ir = parseMarkdown(md);
  const bound = applyDocumentChrome(t, ir);
  assert.equal(bound.token.chrome.footer, '会宁人的年 · 第七期');
  assert.equal(bound.bindings.footer, 'footer');

  // 模板变量照常展开（页脚文案支持任意 frontmatter 键）
  const tpl = parseMarkdown('---\ntitle: "甲"\nseries: "会宁人的年"\nchapter: "第七章"\nfooter: "{series} · {chapter} 手记"\n---\n\n# 标题\n\n正文\n');
  const boundTpl = applyDocumentChrome(t, tpl);
  assert.equal(boundTpl.token.chrome.footer, '会宁人的年 · 第七章 手记');

  // 显式 --footer 覆盖优先于 frontmatter
  const explicit = applyOverrides(t, { footer: '显式页脚' }).token;
  const boundExplicit = applyDocumentChrome(explicit, ir);
  assert.equal(boundExplicit.token.chrome.footer, '显式页脚');
  assert.equal(boundExplicit.bindings.footer, undefined);

  // frontmatter 没写 footer：主题默认保持不变，不产生绑定
  const noFooter = parseMarkdown('---\ntitle: "甲"\n---\n\n# 标题\n\n正文\n');
  const boundNo = applyDocumentChrome(t, noFooter);
  assert.equal(boundNo.token.chrome.footer, t.chrome.footer);
  assert.equal(boundNo.bindings.footer, undefined);

  // 端到端 HTML 的页脚段落出现文档页脚文案
  const { plan, token } = compileToPlan(md, t);
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.ok(html.includes('<span>会宁人的年 · 第七期</span>'), '页脚左侧文案来自 frontmatter');
});

test('v242-4 Studio 预览接口把 footer 绑定透出给参数台', async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try {
    const md = '---\ntitle: "甲"\nfooter: "把页脚写进 frontmatter"\n---\n\n# 标题\n\n正文\n';
    const d = await (await fetch(`http://127.0.0.1:${port}/api/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md, state: { theme: 'editorial', platform: 'xhs' } }),
    })).json();
    assert.equal(d.bindings.footer, 'footer');
    assert.equal(d.chrome.footer, '把页脚写进 frontmatter');
  } finally {
    server.close();
  }
});
