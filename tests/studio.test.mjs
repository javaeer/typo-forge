// Studio 参数台测试：Catalog / 状态归一化 / CLI 同构 / 版式覆盖 / PDF 画幅 / ZIP / HTTP 接口
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vm from 'node:vm';

const require = createRequire(import.meta.url);
const { RATIO_PRESETS, PAPER_PRESETS, formatPaper, paperPreset, ratioPreset } = require('../dist/design/catalog');
const { resolveCanvas, applyOverrides } = require('../dist/design/override');
const { normalizeState, stateToOptions, stateToCli, summarize, emptyState } = require('../dist/studio-options');
const { pdfPageSize, buildHTML } = require('../dist/renderer');
const { buildZip, crc32 } = require('../dist/zip');
const { loadTheme, compileToPlan } = require('../dist/compiler');
const { MD_SNIPPETS } = require('../dist/studio-options');
const { parseMarkdown } = require('../dist/parser');

const ROOT = path.resolve(process.cwd());
const DEMO = fs.readFileSync(path.join(ROOT, 'examples', 'demo.md'), 'utf-8');

test('画幅：目录里每个比例都能解析成像素，且宽固定 1080', () => {
  for (const r of RATIO_PRESETS) {
    const cv = resolveCanvas(r.id);
    assert.ok(cv, `${r.id} 解析失败`);
    assert.equal(cv.width, 1080, `${r.id} 基准宽应为 1080`);
    assert.equal(cv.height, Math.round((1080 * r.h) / r.w), `${r.id} 高度换算不一致`);
  }
});

test('画幅：旧别名与纸张开本仍可用', () => {
  assert.equal(resolveCanvas('portrait').height, 1440);
  assert.equal(resolveCanvas('square').width, 1080);
  assert.equal(resolveCanvas('a4').height, Math.round((1080 * 297) / 210));
  assert.equal(resolveCanvas('a5').id === undefined, true);
  assert.equal(ratioPreset('b5').w, 176);
});

test('画幅：--size 精确像素优先于比例，非法格式报错', () => {
  const cv = resolveCanvas('9:16', '2560x1440');
  assert.deepEqual([cv.width, cv.height], [2560, 1440]);
  assert.throws(() => resolveCanvas(undefined, '1080*1440'), /--size 格式/);
});

test('纸张：8 类全在目录里，默认参数可省略成规范串', () => {
  assert.equal(PAPER_PRESETS.length, 8);
  for (const p of PAPER_PRESETS) assert.ok(p.label && p.hint, `${p.id} 缺少文案`);
  assert.equal(formatPaper('solid'), '');
  assert.equal(formatPaper('grid'), 'grid');
  assert.equal(formatPaper('grid', { size: 48 }), 'grid:size=48');
  assert.equal(formatPaper('noise'), 'noise');
  assert.equal(formatPaper('noise', { opacity: 0.3 }), 'noise:opacity=0.3');
  assert.equal(formatPaper('image', { image: './bg.png' }), 'image:image=./bg.png');
  assert.equal(formatPaper('image', { image: './bg.png', fit: 'contain' }), 'image:image=./bg.png,fit=contain');
  assert.equal(paperPreset('linen').defaults.size, 8);
});

test('状态：归一化丢弃非法值，精确尺寸压过比例', () => {
  const s = normalizeState({
    theme: 'swiss', platform: 'pdf', ratio: '16:9', size: '',
    paper: 'grid', paperOpts: { size: '48', color: 'red', opacity: '' },
    colors: { accent: '#1E6F9F', bg: 'not-a-color', fg: ' #FFFFFF ' },
    font: '  Noto Serif CJK SC  ', archetype: 'bold', density: 'airy',
  });
  assert.equal(s.theme, 'swiss');
  assert.equal(s.paperOpts.size, 48);
  assert.equal(s.paperOpts.color, undefined, '非法颜色应被丢弃');
  assert.equal(s.paperOpts.opacity, undefined, '空值应被丢弃');
  assert.equal(s.colors.accent, '#1E6F9F');
  assert.equal(s.colors.fg, '#FFFFFF', '应去除首尾空格');
  assert.equal(s.colors.bg, undefined);
  assert.equal(s.font, 'Noto Serif CJK SC');
  const withSize = normalizeState({ ratio: '16:9', size: '1080x1080' });
  assert.equal(withSize.size, '1080x1080');
  assert.equal(withSize.ratio, '', '有精确尺寸时应清空比例，避免两个来源打架');
  const bad = normalizeState({ size: 'abc' });
  assert.equal(bad.size, '');
});

test('状态：--paper 串语义与 CLI 完全一致', () => {
  const o = stateToOptions(normalizeState({ paper: 'dots', paperOpts: { size: 32 }, colors: { accent: '#C0392B' }, density: 'compact' }));
  assert.equal(o.paper, 'dots:size=32');
  assert.equal(o.accent, '#C0392B');
  assert.equal(o.density, 'compact');
  assert.equal(o.ratio, undefined, '空比例不应变成参数');
  const solid = stateToOptions(emptyState());
  assert.equal(solid.paper, undefined, 'solid 不应产生 --paper');
});

test('状态：CLI 命令覆盖全部面板项，且每个参数都能被 CLI 解析器读懂', () => {
  const s = normalizeState({
    theme: 'editorial', platform: 'xhs', brand: 'acme',
    ratio: '4:5', paper: 'linen', paperOpts: { size: 10 },
    colors: { accent: '#1E6F9F', bg: '#FFFFFF' },
    font: 'Noto Serif CJK SC', mono: 'JetBrains Mono',
    archetype: 'minimal', density: 'spacious',
  });
  const cli = stateToCli(s, 'a.md', 'out');
  assert.match(cli, /^typoforge render a\.md/);
  assert.match(cli, /--theme editorial/);
  assert.match(cli, /--platform xhs/);
  assert.match(cli, /--brand acme/);
  assert.match(cli, /--ratio 4:5/);
  assert.match(cli, /--paper linen:size=10/);
  assert.match(cli, /--accent #1E6F9F/);
  assert.match(cli, /--bg #FFFFFF/);
  assert.match(cli, /--font "Noto Serif CJK SC"/);
  assert.match(cli, /--mono "JetBrains Mono"/);
  assert.match(cli, /--archetype minimal/);
  assert.match(cli, /--density spacious/);
  assert.match(cli, /-o out$/);
  // 精确尺寸优先时不应再出现 --ratio
  const cli2 = stateToCli(normalizeState({ size: '1080x1080', ratio: '16:9' }));
  assert.match(cli2, /--size 1080x1080/);
  assert.ok(!/--ratio/.test(cli2));
  // 摘要给人看：只列被改过的项
  assert.deepEqual(summarize(emptyState()), []);
});

test('覆盖层：运行时切版式，字阶与配方同步变化', () => {
  const base = loadTheme('editorial');
  const normal = applyOverrides(base, {}).token;
  assert.equal(normal.recipe, undefined, '缺省不应写入 recipe，保证默认路径零变化');
  assert.deepEqual(normal.type.scale, base.type.scale);

  const compact = applyOverrides(base, { density: 'compact' }).token;
  assert.equal(compact.recipe.density, 'compact');
  assert.ok(compact.type.scale[0] < base.type.scale[0], '紧凑应缩小字阶');
  assert.ok(compact.space.cardPadding < base.space.cardPadding);

  const airy = applyOverrides(base, { density: 'airy' }).token;
  assert.ok(airy.type.scale[0] > base.type.scale[0], '疏朗应放大字阶');

  const bold = applyOverrides(base, { archetype: 'bold' }).token;
  assert.equal(bold.recipe.archetype, 'bold');
  assert.equal(bold.recipe.ornament.headingRule, 'underline');
  assert.equal(bold.recipe.density, 'normal', '只给原型时密度应落回 normal');

  assert.throws(() => applyOverrides(base, { density: 'nope' }), /未知密度档/);
});

test('渲染：仅有密度变化时也产出 CSS 覆盖（否则下拉框等于没用）', () => {
  const base = loadTheme('editorial');
  const { plan } = compileToPlan(DEMO, base, 'demo.md');
  const plain = buildHTML(plan.pages[0], base, 1, plan.pages.length, 1);
  assert.ok(!plain.includes('recipe override'), '缺省不应出现配方覆盖规则');

  const compact = applyOverrides(base, { density: 'compact' }).token;
  const html = buildHTML(plan.pages[0], compact, 1, plan.pages.length, 1);
  assert.ok(html.includes('recipe override: editorial/compact'));
  const expectLh = (base.type.lineHeight * 0.85).toFixed(2);
  assert.ok(html.includes(`line-height:${expectLh}`), `应写入行高 ${expectLh}`);
});

test('渲染：页眉页脚跟随安全区，默认值仍是 44 / 40（基线不变）', () => {
  const base = loadTheme('editorial');
  const { plan } = compileToPlan('# 标题\n\n正文', base, 'x.md');
  const html = buildHTML(plan.pages[0], base, 1, 1, 1);
  assert.ok(html.includes('top:44px'), '默认页眉仍在 44px');
  assert.ok(html.includes('bottom:40px'), '默认页脚仍在 40px');
  const small = applyOverrides(base, { size: '1080x1080' }).token;
  const html2 = buildHTML(plan.pages[0], small, 1, 1, 1);
  assert.ok(!html2.includes('top:44px'), '窄画幅下页眉应上移');
});

test('PDF：默认画幅出 A4，改过画幅按画幅出页', () => {
  const base = loadTheme('editorial');
  assert.deepEqual(pdfPageSize(base), { format: 'A4' });
  const wide = applyOverrides(base, { ratio: '16:9' }).token;
  assert.deepEqual(pdfPageSize(wide), { width: '1080px', height: '608px' });
});

test('ZIP：CRC32 与已知值一致，包结构可被标准工具识别', () => {
  assert.equal(crc32(Buffer.from('hello')), 0x3610a686);
  const buf = buildZip([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'b/c.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  ]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50, '本地文件头');
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50, 'EOCD');
  assert.equal(buf.readUInt16LE(buf.length - 12), 2, '条目数');
  // 同一内容两次打包字节一致（确定性：固定时间戳）
  assert.equal(crc32(buildZip([{ name: 'a', data: Buffer.from('x') }])), crc32(buildZip([{ name: 'a', data: Buffer.from('x') }])));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-zip-'));
  fs.writeFileSync(path.join(tmp, 'z.zip'), buf);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Studio HTTP：config / preview / patch 全链路可用', async () => {
  const { createStudioServer } = require('../dist/studio');
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.ok(cfg.ratios.length >= 12, '画幅目录应完整');
    assert.equal(cfg.papers.length, 8);
    assert.ok(cfg.platforms.length >= 16, '平台下拉应含全部平台');
    assert.ok(cfg.colors.length === 6, '配色六槽位');
    assert.ok(cfg.archetypes.length === 5);

    const pv = await (await fetch(`${base}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: DEMO, state: { theme: 'editorial', platform: 'xhs', ratio: '16:9', paper: 'grid', colors: { accent: '#1E6F9F' }, archetype: 'swiss', density: 'compact' } }),
    })).json();
    assert.equal(pv.meta.canvas.width, 1080);
    assert.equal(pv.meta.canvas.height, 608);
    assert.equal(pv.meta.paper, 'grid');
    assert.equal(pv.meta.recipe, 'swiss/compact');
    assert.ok(pv.meta.notes.some((n) => n.includes('16:9')), '应回报覆盖说明');
    assert.ok(pv.html.length === pv.meta.pages);
    assert.match(pv.cli, /--ratio 16:9/);
    assert.ok(pv.outline.length > 0, '块大纲用于双向绑定');

    // 缺省路径：不带任何覆盖时不应产生 notes
    const plain = await (await fetch(`${base}/api/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: DEMO, state: { theme: 'editorial', platform: 'xhs' } }),
    })).json();
    assert.equal(plain.meta.notes.length, 0);
    assert.equal(plain.meta.canvas.height, 1440);

    const id = pv.outline[0].id;
    const patched = await (await fetch(`${base}/api/patch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: DEMO, id, text: '改过的标题', state: {} }),
    })).json();
    assert.match(patched.markdown, /改过的标题/);

    const notFound = await fetch(`${base}/api/file?d=../etc&f=passwd`);
    assert.equal(notFound.status, 400, '路径穿越应被拒');
  } finally {
    server.close();
  }
});

test('Markdown 上传：只接受相对路径 + markdown 扩展名，穿越与异类文件一律丢弃', () => {
  const ok = normalizeState({ file: '.studio/uploads/我的推文.md' });
  assert.equal(ok.file, '.studio/uploads/我的推文.md');

  for (const bad of ['../../etc/passwd.md', '/etc/x.md', 'C:\\x.md', 'logo.png', '.studio/x.exe', 'a'.repeat(201)]) {
    const st = normalizeState({ file: bad });
    assert.equal(st.file, undefined, `应丢弃：${bad}`);
  }
  // 不传就是没有，绝不给默认值（默认文件的语义只属于 /api/demo）
  assert.equal(normalizeState({}).file, undefined);
});

test('Markdown 上传：等价命令的输入跟随上传文件，否则回落到示例', () => {
  const st = normalizeState({ theme: 'editorial', platform: 'xhs', file: '.studio/uploads/我的推文.md' });
  assert.match(stateToCli(st), /^typoforge render \.studio\/uploads\/我的推文\.md /);
  // 显式传入的输入路径优先于状态
  assert.match(stateToCli(st, 'posts/a.md'), /^typoforge render posts\/a\.md /);
  // 没有上传时保持旧行为（示例文件），老脚本/文档不受影响
  assert.match(stateToCli(normalizeState({})), /^typoforge render examples\/demo\.md /);
});

test('指令块模板：每个模板自身都是合法 Markdown，插进编辑器不会立刻报错', () => {
  for (const snip of MD_SNIPPETS) {
    const ir = parseMarkdown(snip.text, 'snippet.md');
    assert.equal(ir.blocks.length, 1, `${snip.id} 模板应解析出正好一个块`);
    assert.equal(ir.blocks[0].type, 'directive', `${snip.id} 模板不是指令块`);
    assert.equal(ir.blocks[0].directive.kind, snip.id, `${snip.id} 模板种类不符`);
    assert.ok(snip.label && snip.hint, `${snip.id} 缺文案`);
  }
});

test('页面脚本：对 HTTP 响应里的 <script> 做语法校验（白屏事故的回归哨兵）', async () => {
  const { createStudioServer } = require('../dist/studio');
  const { listen, server } = createStudioServer();
  try {
    const port = await listen(0);
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    // 注意：校验对象必须是 HTTP 响应里的源码，不是 dist/*.js ——
    // 页面脚本住在模板字符串里，反斜杠会在运行时折叠，tsc 看不出来（施工图 §12.3）
    const m = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(m, '页面里应有内联脚本');
    assert.doesNotThrow(() => new vm.Script(m[1]), '页面脚本语法必须合法');
    assert.match(html, /插入指令块/, '面板要有指令块插入入口');
    assert.match(m[1], /const SNIPS = \{/, '模板要从 MD_SNIPPETS 注入');
  } finally {
    server.close();
  }
});
