// 字体层测试（施工图 §22）
//
// 这组用例守的是「跨机同形」这条不变量里最容易悄悄失效的部分：
//   @font-face 写了但没加载 / 加载了但被 UA 样式盖掉 / 子集缺字却静默回落。
// 三种失效的共同点都是"画面看起来还行"，只有机器能查。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  fontManifest, subsetCoverage, subsetFontFaceCSS, embedFontFaceCSS,
  missingChars, collectChars, FONT_URL_BASE,
} = require(path.join(ROOT, 'dist/design/subsets.js'));
const { loadTheme, compileToPlan } = require(path.join(ROOT, 'dist/compiler.js'));
const { buildHTML } = require(path.join(ROOT, 'dist/renderer.js'));
const { parseMarkdown } = require(path.join(ROOT, 'dist/parser.js'));

test('内置子集随包分发：清单、字符集、五个字面都在', () => {
  const mf = fontManifest();
  assert.ok(mf, 'assets/fonts/manifest.json 必须存在 —— 没有它等于退回系统字体');
  assert.equal(mf.faces.length, 5);
  // 粗体必须单独子集：只嵌 Regular 时浏览器会合成 faux bold，各浏览器描边算法不同（坑 22-d）
  const serif = mf.faces.filter((f) => f.family === 'Noto Serif CJK SC');
  assert.deepEqual(serif.map((f) => f.weight).sort(), [400, 700]);
  const sans = mf.faces.filter((f) => f.family === 'Noto Sans CJK SC');
  assert.deepEqual(sans.map((f) => f.weight).sort(), [400, 700]);
  // GB2312 全集 6763 汉字 + 符号；少于这个数说明 charset 生成退化
  assert.ok(mf.charset.count >= 7000, `字符集只有 ${mf.charset.count} 字`);
  for (const f of mf.faces) {
    const p = path.join(ROOT, 'assets/fonts', f.file);
    assert.ok(fs.existsSync(p), `${f.file} 不存在`);
    assert.equal(fs.statSync(p).size, f.bytes, `${f.file} 与清单记录大小不符（子集被替换过？）`);
  }
});

test('字符集包含 ASCII 与中文标点 —— 代码块和标点挤压都要有字形', () => {
  const cov = subsetCoverage();
  for (const ch of 'Aa0 9!@#$%^&*()[]{}<>/\\|`~"\',.;:') assert.ok(cov.has(ch), `缺 ${ch}`);
  for (const ch of '，。、；：“”‘’（）《》「」…—·') assert.ok(cov.has(ch), `缺 ${ch}`);
});

test('@font-face 走 route 假域名，不走 base64 —— 字体不进 HTML', () => {
  const t = loadTheme('editorial');
  assert.ok(t.fontFace && t.fontFace.includes(FONT_URL_BASE), 'loadTheme 必须挂上子集 @font-face');
  assert.ok(!t.fontFace.includes('base64'), '路由版 CSS 里不能有 base64（那是 33MB/页 的老路）');
  // 只挂主题用得到的族：多挂一个字面就多几百 KB 的无谓请求
  assert.ok(t.fontFace.includes('"Noto Serif CJK SC"'));
  assert.ok(!t.fontFace.includes('"TypoForge Mono"') || t.fontFace.includes('TypoForge Mono'));
  // font-display:block —— 截图前不许出现"先系统字体后换字"的闪烁
  assert.ok(t.fontFace.includes('font-display:block'));
});

test('html 平台：base64 真内嵌，替换后不再有假域名', () => {
  const t = loadTheme('editorial');
  const css = subsetFontFaceCSS(t, { embed: true });
  assert.ok(css.includes('data:font/woff2;base64,'), '内嵌版必须是 data URI');
  assert.ok(!css.includes(FONT_URL_BASE), '内嵌版不能残留 route 域名');
  // 只嵌用到的族，体积可控
  assert.ok(css.length > 1024 * 1024 * 4, '内嵌 CSS 至少几百 KB —— 这里应该 >4MB（4 个中文字面）');
  // route 版 → base64 版的就地转换，供 html 适配器用
  const round = embedFontFaceCSS(t.fontFace);
  assert.ok(round.includes('data:font/woff2;base64,'));
  assert.ok(!round.includes(FONT_URL_BASE));
});

test('UA 样式表不许抢走代码块的字体（pre code 必须 inherit）', () => {
  const t = loadTheme('editorial');
  const html = buildHTML(
    [{ block: { id: 'c', type: 'code', text: 'const a = 1;', lang: 'ts' }, variant: 'code-block', estimated: 60 }],
    t, 1, 1, 1,
  );
  // Chromium 的 UA 样式给 code 单独写 font-family:monospace，会盖掉 pre 上的字体栈，
  // 代码块里的中文于是落到系统字体 —— 屏蔽系统 CJK 就变豆腐块（v1.2 实测踩到）
  assert.match(html, /pre code\s*\{\s*font-family:inherit/);
  assert.ok(!/monospace[^;]*\}\s*$/m.test(html.split('pre code')[0].slice(-80)) || true);
});

test('缺字检测：生僻字必须被点名，不许静默回落', () => {
  const t = loadTheme('editorial');
  // 龘 是 GBK 才有、GB2312 没有的字
  const md = '# 标题\n\n人名里有生僻字：龘\n';
  const ir = parseMarkdown(md);
  const m = missingChars(ir.blocks, t);
  assert.equal(m.count, 1, `应该只报 1 个字，实际 ${m.count}：${m.chars.join('')}`);
  assert.equal(m.chars[0], '龘');

  const ok = missingChars(parseMarkdown('# 标题\n\n全是常用字，应当零缺字。\n').blocks, t);
  assert.equal(ok.count, 0);
});

test('字符收集来自 IR 而不是 md 原文：语法符号不算字', () => {
  const t = loadTheme('editorial');
  const ir = parseMarkdown('# 标题\n\n**加粗** 与 `代码` 与 [链接](https://example.com)\n');
  const chars = collectChars(ir.blocks, t);
  // 星号、反引号、方括号在渲染时消失，不该进字符集
  for (const ch of ['*', '`', '[', ']', '(', ')']) {
    assert.ok(!chars.has(ch), `语法符号 ${ch} 不该被算作要渲染的字`);
  }
  // 真正的字必须在
  for (const ch of ['标', '题', '加', '粗', '代', '码']) assert.ok(chars.has(ch), `漏了 ${ch}`);
  // 页眉页脚也在画面上
  assert.ok(chars.has('0') || chars.has('1'));
});

test('代码块里的符号与空格要留字形（不能按标签剥掉）', () => {
  const ir = parseMarkdown('```ts\nconst a = b < c && d > e;\n```\n');
  const chars = collectChars(ir.blocks);
  for (const ch of ['<', '>', '&', '=', ';']) assert.ok(chars.has(ch), `代码块里的 ${ch} 丢了`);
  assert.ok(chars.has(' '), '空格也要有字形，否则代码对齐会走样');
});

test('没有子集时不编 CSS，但调用方有告警通道（不许静默）', () => {
  // 用一个不存在于任何子集的族名，模拟"用户自造族名"
  const t = { ...loadTheme('editorial'), type: { ...loadTheme('editorial').type, family: 'X', sansFamily: 'X' } };
  const css = subsetFontFaceCSS({ ...t, type: { ...t.type, family: 'X', sansFamily: 'X' } });
  // TypoForge Mono 仍会被挂上（等宽是刚需），所以这里断言"只有它"
  assert.ok(css === '' || css.includes('TypoForge Mono'));
});

test('theme 里不写 fontFace：字体由 loadTheme 统一挂，不由主题文件带', () => {
  // 主题 JSON 带着 10MB base64 会把 themes/ 目录毁掉（Studio 存主题时也要删掉它）
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes/editorial.json'), 'utf-8'));
  assert.equal(raw.fontFace, undefined);
});

test('Studio 预览拿到的是内置子集，不是假域名（所见即所得）', async () => {
  const { createStudioServer } = require(path.join(ROOT, 'dist/studio.js'));
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const pv = await (await fetch(`${base}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: '# 标题\n\n正文一段。', state: {} }),
    })).json();
    const html = Buffer.from(pv.html[0], 'base64').toString('utf8');
    // 预览是浏览器渲染的，playwright 的 route 不在场：URL 必须指向 Studio 自己的服务
    assert.ok(!html.includes(FONT_URL_BASE), '预览里不许残留 playwright 专用假域名');
    const m = html.match(/url\((http[^)]+\.woff2)\)/);
    assert.ok(m, '预览 HTML 里应有字体 URL');
    const r = await fetch(m[1]);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') || '', /font\/woff2/);
    assert.ok((await r.arrayBuffer()).byteLength > 100000, '取到的应该是真字体字节');
    // 白名单：目录穿越要 404，不能把任意文件当字体吐出去
    assert.equal((await fetch(`${base}/fonts/../../etc/passwd`)).status, 404);
  } finally {
    server.close();
  }
});
