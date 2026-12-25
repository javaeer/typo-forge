// v3.0 审计 A 批守门：数据无损与安全收口
// 覆盖 A1 脚注无损读写、A2 code/chart 跳过与 data-src 剥离、A3 安全四连、A4 装裱帧覆盖与颜色归一化
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseMarkdown } from '../dist/parser.js';
import { formOf, validateForm, applyForm } from '../dist/block-forms.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { paperCSS, assertSafeColor } from '../dist/design/paper.js';
import { formatImageFrameArgs, frameShadowCSS, withAlpha } from '../dist/design/image-frame.js';
import { readFrontmatter, writeFrontmatter } from '../dist/frontmatter-edit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- A1 脚注无损 ----

test('A1 分散脚注：改/增/删后中间正文逐字节保留', () => {
  const md = [
    '正文开头',
    '',
    '[^1]: 脚注一',
    '  续行内容',
    '',
    ...Array.from({ length: 10 }, (_, i) => `正文第 ${i + 1} 行，绝对不能丢`),
    '',
    '[^2]: 脚注二',
    '',
  ].join('\n');
  const fb = parseMarkdown(md).blocks.find((b) => b.type === 'footnotes');
  assert.ok(fb && fb.footnotes.length === 2);
  assert.deepEqual(fb.footnotes[0].src, { start: 2, end: 3 });
  const idx2 = md.split('\n').indexOf('[^2]: 脚注二');
  assert.deepEqual(fb.footnotes[1].src, { start: idx2, end: idx2 });
  const f = formOf(fb, md);
  assert.equal(f.items[0].text, '脚注一 续行内容', '缩进续行应合入表单');

  // 改第一条 + 删第二条 + 新增中文 ID
  const next = validateForm({
    ...f,
    items: [{ id: '1', text: '改过的脚注一' }, { id: '注新', text: '新中文脚注' }],
  }, 'footnotes');
  const out = applyForm(md, fb, next).markdown;
  for (let i = 1; i <= 10; i++) assert.ok(out.includes(`正文第 ${i} 行，绝对不能丢`));
  assert.ok(out.includes('[^1]: 改过的脚注一'));
  assert.ok(out.includes('[^注新]: 新中文脚注'));
  assert.ok(!out.includes('[^2]: 脚注二'));
  assert.ok(!out.includes('续行内容'), '续行已并入单行脚注');

  // 全删：正文仍逐字保留
  const empty = validateForm({ ...f, items: [{ id: '1', text: 'x' }] }, 'footnotes');
  const out2 = applyForm(md, fb, empty).markdown;
  for (let i = 1; i <= 10; i++) assert.ok(out2.includes(`正文第 ${i} 行，绝对不能丢`));
});

test('A1 脚注 ID 与解析器同源：Unicode 可编辑，空格/空 ID 仍拒绝', () => {
  const md = '正文\n\n[^注1]: 中文编号\n';
  const fb = parseMarkdown(md).blocks.find((b) => b.type === 'footnotes');
  const f = formOf(fb, md);
  const next = validateForm({ ...f, items: [{ id: '注1', text: '改过' }] }, 'footnotes');
  assert.equal(applyForm(md, fb, next).markdown, '正文\n\n[^注1]: 改过\n');
  assert.throws(() => validateForm({ kind: 'footnotes', items: [{ id: 'bad id', text: 'a' }] }, 'footnotes'), /编号不合法/);
  assert.throws(() => validateForm({ kind: 'footnotes', items: [{ id: 'a]b', text: 'a' }] }, 'footnotes'), /编号不合法/);
});

// ---- A2 resolveImages ----

test('A2 代码块/图表块里的示例 inline-img 不触发编译错误，行内图剥离 data-src', () => {
  const code = '```html\n<img class="inline-img" data-src="/etc/passwd" src="x.png">\n```';
  const r = compileToPlan(code, loadTheme('editorial'));
  assert.equal(r.ir.blocks[0].type, 'code');
  assert.equal(r.ir.blocks[0].text, '<img class="inline-img" data-src="/etc/passwd" src="x.png">');
  const inline = compileToPlan('段落 ![小图](./assets/placeholder-image.svg) 图', loadTheme('editorial'));
  assert.match(inline.ir.blocks[0].text, /src="data:image\/svg\+xml;base64,/);
  assert.ok(!inline.ir.blocks[0].text.includes('data-src='), '导出 HTML 不应残留本地相对路径');
});

// ---- A3 安全四连 ----

test('A3 paperCSS 严格颜色校验：绕过 parsePaper 的主题 JSON 也拦得住', () => {
  const token = loadTheme('editorial');
  assert.throws(() => assertSafeColor('#88855', '纸张'), /非法/);
  assert.throws(() => assertSafeColor('red;background:url(evil)', '纸张'), /非法/);
  assert.throws(() => paperCSS({ kind: 'grid', color: '#88855' }, token), /非法/);
  assert.throws(() => paperCSS({ kind: 'gradient', from: '#fff; } body{x:', to: '#000' }, token), /非法/);
  assert.throws(() => paperCSS({ kind: 'noise', color: 'expression(1)' }, token), /非法/);
  // 合法色值保持原有输出
  assert.ok(paperCSS({ kind: 'grid', color: '#888888' }, token).includes('#888888'));
  assert.ok(paperCSS({ kind: 'gradient', from: '#FFFFFF', to: '#000000' }, token).includes('#FFFFFF, #000000'));
});

test('A3 frontmatter 原型键在读写两侧都被拦截', () => {
  // 对象字面量 { __proto__: 'x' } 不产生自有键，须用 JSON.parse 模拟外部输入
  assert.throws(() => writeFrontmatter('正文', JSON.parse('{"__proto__":"x"}')), /原型/);
  assert.throws(() => writeFrontmatter('正文', JSON.parse('{"constructor":"x"}')), /原型/);
  assert.throws(() => writeFrontmatter('正文', JSON.parse('{"prototype":"x"}')), /原型/);
  const r = readFrontmatter('---\n__proto__: evil\ntitle: 正常\n---\n正文');
  assert.equal(r.values.title, '正常');
  assert.equal(Object.getPrototypeOf(r.values), null);
  assert.equal(({}).evil, undefined, '不得污染 Object.prototype');
});

test('A3 MCP outDir 软链逃逸被拒绝', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-mcp-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-out-'));
  fs.symlinkSync(outside, path.join(cwd, 'escape'));
  const msg = JSON.stringify({ id: 1, method: 'tools/call', params: { name: 'typoforge_render', arguments: { outDir: 'escape', markdown: '# hi' } } }) + '\n';
  const r = spawnSync(process.execPath, [path.join(ROOT, 'dist', 'cli.js'), 'mcp'], { cwd, input: msg, encoding: 'utf-8' });
  const line = r.stdout.split('\n').find((l) => l.includes('"id":1'));
  assert.ok(line, 'MCP 应返回响应');
  assert.ok(line && line.includes('符号链接越出当前工作目录'), line);
  fs.rmSync(cwd, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

test('A3 含 frontmatter 时未闭合指令块报错行号准确', () => {
  const md = '---\ntitle: t\ndate: d\nbadge: b\nseries: s\n---\n正文\n\n:::stat 87%\n忘了收尾';
  assert.throws(() => parseMarkdown(md), /第 9 行 :::stat/);
});

// ---- A4 装裱帧 ----

test('A4 plain 覆盖全局 + 颜色归一化不产出无效 CSS', () => {
  assert.equal(formatImageFrameArgs({ kind: 'plain' }), 'frame=plain');
  assert.equal(formatImageFrameArgs({}), '');
  assert.equal(withAlpha('#888888', 0.33), '#88888854');
  assert.equal(withAlpha('#888', 0.33), '#88888854');
  assert.match(withAlpha('rgb(136,129,117)', 0.4), /^rgba\(136,129,117,0\.4\)$/);
  assert.match(withAlpha('gray', 0.5), /^color-mix\(in srgb, gray 50%, transparent\)$/);
  assert.equal(withAlpha('not a color!', 0.5), '#8A8175');
  assert.match(frameShadowCSS('soft', { color: { muted: '#888' } }), /^0 8px 26px #[0-9a-fA-F]{8}$/);
  const md = '![题注](./assets/placeholder-image.svg){frame=sticky,tone=yellow}';
  const b = parseMarkdown(md).blocks.find((x) => x.type === 'image');
  const f = formOf(b, md);
  const next = validateForm({ ...f, frame: { kind: 'plain' } }, 'image');
  assert.equal(applyForm(md, b, next).markdown, '![题注](./assets/placeholder-image.svg){frame=plain}');
});
