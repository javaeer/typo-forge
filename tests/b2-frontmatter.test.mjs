// B2：frontmatter 解析 + 模板变量 + 版式绑定（问题 3）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseMarkdown } from '../dist/parser.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { applyDocumentChrome } from '../dist/document-chrome.js';
import { renderChromeTemplate } from '../dist/template.js';
import { applyOverrides } from '../dist/design/override.js';
import { stateToCli, normalizeState } from '../dist/studio-options.js';
import { runGeneralRules } from '../dist/check/rules.js';
import { buildHTML } from '../dist/renderer/html.js';

const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'examples', 'series-chapter.md'), 'utf-8');
const t = loadTheme('editorial');

test('B2-1 纯规则 frontmatter 解析：不污染正文、行号绝对、title 优先', () => {
  const ir = parseMarkdown(SAMPLE, 'series-chapter.md');
  assert.equal(ir.meta.frontmatter.title, '初新：人和牲口一起迎喜神');
  assert.equal(ir.meta.frontmatter.series, '会宁人的年');
  assert.equal(ir.meta.frontmatter.badge, '会宁人的年 · 第七章');
  assert.equal(ir.meta.frontmatter.prev, '第六章 · 禁忌');
  assert.equal(ir.meta.frontmatter.next, '第八章 · 接灶神与折箩');
  assert.equal(ir.meta.title, '初新：人和牲口一起迎喜神');
  assert.ok(!ir.blocks.some((b) => b.text.includes('series:') || b.text.includes('title:')));
  assert.ok(!ir.blocks.some((b) => b.type === 'divider'));
  // frontmatter 占 10 行（0..9）+ 1 空行，正文 h1 在第 12 行（0-based 11）
  const h1 = ir.blocks.find((b) => b.type === 'heading' && b.level === 1);
  assert.equal(h1.src.start, 11);
  // 引号剥除、非法行产 FM-002
  const bad = parseMarkdown('---\ntitle: "甲"\nnot a kv\n---\n\n# 正文\n');
  assert.equal(bad.meta.frontmatter.title, '甲');
  assert.ok(bad.diagnostics.some((d) => d.rule === 'FM-002'));
  // 未闭合的 --- 不当 frontmatter
  const unclosed = parseMarkdown('---\n# 正文\n');
  assert.equal(unclosed.meta.frontmatter, undefined);
});

test('B2-2 默认绑定：badge→封面标识、series·chapter·season→页眉、prev/next→导航', () => {
  const ir = parseMarkdown(SAMPLE);
  const { token, bindings } = applyDocumentChrome(t, ir);
  assert.equal(token.chrome.coverKicker, '会宁人的年 · 第七章');
  assert.equal(token.chrome.brand, '会宁人的年 · 第七章 · 正月初一上午');
  assert.equal(token.chrome.prev, '第六章 · 禁忌');
  assert.equal(token.chrome.next, '第八章 · 接灶神与折箩');
  assert.equal(bindings.coverKicker, 'badge');
  assert.equal(token.chrome.pageNumber, undefined);
  // 无 frontmatter 时原样返回同一引用
  const plain = parseMarkdown('# 标题\n\n正文\n');
  assert.equal(applyDocumentChrome(t, plain).token, t);
});

test('B2-3 模板变量：内建 + 任意 frontmatter 键；未定义占位保留并报 FM-003', () => {
  const r = renderChromeTemplate('{series} · {chapter} / {title}', { series: '会宁人的年', chapter: '第七章', title: '初新' });
  assert.equal(r.text, '会宁人的年 · 第七章 / 初新');
  assert.deepEqual(r.undefinedKeys, []);
  const miss = renderChromeTemplate('{series} {unknown}', { series: '会宁人的年' });
  assert.equal(miss.text, '会宁人的年 {unknown}');
  assert.deepEqual(miss.undefinedKeys, ['unknown']);
  // 无占位符原样返回
  assert.equal(renderChromeTemplate('FEATURE / 专题', {}).text, 'FEATURE / 专题');
  // 端到端：自定义 header 用 {series} 展开，未定义键报 FM-003
  const base = applyOverrides(t, { header: '{series} · {chapter} · {ghost}' }).token;
  const ir = parseMarkdown(SAMPLE);
  const bound = applyDocumentChrome(base, ir);
  assert.equal(bound.token.chrome.brand, '会宁人的年 · 第七章 · {ghost}');
  assert.ok(bound.diagnostics.some((d) => d.rule === 'FM-003' && d.message.includes('{ghost}')));
});

test('B2-4 优先级：显式覆盖 > frontmatter > 主题默认；check 输出 FM 规则', () => {
  const { token: explicit, plan } = compileToPlan(SAMPLE, applyOverrides(t, { header: '显式页眉', badge: '显式徽标' }).token);
  assert.equal(explicit.chrome.brand, '显式页眉');
  assert.equal(explicit.chrome.coverKicker, '会宁人的年 · 第七章'); // frontmatter 覆盖主题默认
  const diags = runGeneralRules(parseMarkdown(SAMPLE), plan, t);
  assert.ok(diags.some((d) => d.rule.startsWith('FM-')) === false); // 样稿无 FM 问题
  const withGhost = compileToPlan(SAMPLE, applyOverrides(t, { footer: '{ghost}' }).token);
  assert.ok(withGhost.ir.diagnostics.some((d) => d.rule === 'FM-003'));
  assert.ok(runGeneralRules(withGhost.ir, withGhost.plan, t).some((d) => d.rule === 'FM-003'));
  // 缺 title 的 frontmatter 报 FM-001
  const noTitle = parseMarkdown('---\nseries: "甲"\n---\n\n# 标题\n\n正文\n');
  assert.ok(runGeneralRules(noTitle, compileToPlan('---\nseries: "甲"\n---\n\n# 标题\n\n正文\n', t).plan, t).some((d) => d.rule === 'FM-001'));
});

test('B2-5 渲染 HTML：封面 kicker=badge、页眉 series·chapter、章节导航 prev/next', () => {
  const { plan, token } = compileToPlan(SAMPLE, t);
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.ok(html.includes('会宁人的年 · 第七章'), '封面 kicker');
  assert.ok(html.includes('会宁人的年 · 第七章 · 正月初一上午'), '页眉');
  assert.ok(html.includes('第六章 · 禁忌'), '上一章');
  assert.ok(html.includes('第八章 · 接灶神与折箩'), '下一章');
  assert.ok(html.includes('class="fm-nav"'), '导航行');
  // 无 frontmatter 的 HTML 不出现 nav/badge 节点
  const plain = compileToPlan('# 标题\n\n正文\n', t);
  const plainHTML = buildHTML(plain.plan.pages[0], plain.token, 1, plain.plan.pages.length, 1);
  assert.ok(!plainHTML.includes('fm-nav') && !plainHTML.includes('fm-badge'));
});

test('B2-6 Studio 状态与 CLI 三态同步 --badge/--prev/--next', () => {
  const st = normalizeState({ badge: '自定义徽标', prev: '', next: '下一节' });
  assert.equal(st.badge, '自定义徽标');
  assert.equal(st.prev, '');
  assert.equal(st.next, '下一节');
  const cli = stateToCli(st);
  assert.ok(cli.includes('--badge 自定义徽标') && cli.includes("--prev ''") && cli.includes('--next 下一节'), cli);
});
