// v2.5.0 覆盖：生成物「各部分字号」独立控制（--font-size 部件=px / Studio 各级字号）
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { applyOverrides } from '../dist/design/override.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { buildHTML } from '../dist/renderer.js';
import { normalizeState, stateToOptions, stateToCli, summarize } from '../dist/studio-options.js';
import { FONT_SIZE_PARTS, FONT_SIZE_KEYS, defaultSizes, typeSizes, parseFontSizeArgs } from '../dist/design/type-parts.js';
import { createStudioServer } from '../dist/studio.js';

const ROOT = process.cwd();
const base = loadTheme('editorial');

const SAMPLE = [
  '# 标题一',
  '',
  '## 标题二',
  '',
  '这是一段正文，用来观察正文字号与分页。',
  '',
  '> 一句引用。',
  '',
  '行内 `code` 与 ~~删除~~。',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  '| 列一 | 列二 |',
  '| --- | --- |',
  '| 甲 | 乙 |',
  '',
  ':::stat 87%',
  '一句话说明',
  '备注文字',
  ':::',
  '',
  '术语甲',
  ': 定义内容',
  '',
  '脚注引用[^1]。',
  '',
  '[^1]: 脚注正文。',
  '',
].join('\n');

const render = (opts, md = SAMPLE) => {
  const { token, notes } = applyOverrides(base, opts);
  const { plan, token: docToken } = compileToPlan(md, token, 'x.md');
  return {
    notes,
    pages: plan.pages.length,
    sizes: typeSizes(docToken),
    html: plan.pages.map((slots, i) => buildHTML(slots, docToken, i + 1, plan.pages.length, 1)).join('\n'),
  };
};

test('FP1 默认逐字节等价原公式：30 个部件全覆盖、无覆盖时等于 defaultSizes', () => {
  assert.equal(FONT_SIZE_PARTS.length, 30);
  assert.equal(new Set(FONT_SIZE_KEYS).size, 30);
  const d = defaultSizes(base);
  assert.deepEqual(typeSizes(base), d);
  assert.deepEqual(typeSizes(applyOverrides(base, {}).token), d);
  assert.deepEqual(typeSizes(applyOverrides(base, { fontScale: 1 }).token), d);
  assert.equal(base.type.sizes, undefined);
});

test('FP2 单部件独立生效，其余分毫不动（body / table / code / h1 / statNum）', () => {
  const d = render({});
  const cases = [
    ['body', 48, /p \{ font-size:48px/],
    ['table', 21, /\.table-slot table \{[^}]*font-size:21px/],
    ['code', 18, /pre \{[^}]*font-size:18px/],
    ['h1', 70, /h1 \{ font-size:70px/],
    ['statNum', 96, /\.stat-num \{ font-size:96px/],
    ['quote', 44, /blockquote \{ font-size:44px/],
  ];
  for (const [key, px, re] of cases) {
    const r = render({ fontSizes: { [key]: px } });
    assert.equal(r.sizes[key], px, `${key} 应独立变为 ${px}`);
    assert.match(r.html, re, `${key} 的 CSS 应出现 ${px}px`);
    for (const other of FONT_SIZE_KEYS.filter((k) => k !== key)) {
      assert.equal(r.sizes[other], d.sizes[other], `只改 ${key} 不得影响 ${other}`);
    }
  }
  // 每个部件都能独立覆盖并反映到 CSS
  for (const p of FONT_SIZE_PARTS) {
    const r = render({ fontSizes: { [p.key]: 33 } });
    assert.equal(r.sizes[p.key], 33, `部件 ${p.key} 应可独立设为 33px`);
  }
});

test('FP3 估算与实绘同源：改部件字号后分页随之重算', () => {
  const long = Array.from({ length: 12 }, (_, i) =>
    `第${i + 1}段：这是一段较长的正文，用来观察正文字号变化后估算高度与分页如何随之重算。`).join('\n\n');
  const big = render({ fontSizes: { body: 60 } }, long);
  const small = render({ fontSizes: { body: 14 } }, long);
  assert.ok(big.pages > small.pages, `放大正文应导致页数增加（${big.pages} vs ${small.pages}）`);
  assert.match(big.html, /p \{ font-size:60px/);
  assert.match(small.html, /p \{ font-size:14px/);
});

test('FP4 优先级与正交：部件覆盖 > fontScale > 画幅/密度倍率，双次渲染一致', () => {
  const r = render({ fontScale: 1.2, ratio: '16:9', density: 'compact', fontSizes: { body: 40, h1: 80 } });
  assert.equal(r.sizes.body, 40, '部件覆盖优先于全局倍率');
  assert.equal(r.sizes.h1, 80);
  assert.equal(r.sizes.table, defaultSizes(applyOverrides(base, { fontScale: 1.2, ratio: '16:9', density: 'compact' }).token).table,
    '未覆盖部件仍走全局倍率/画幅/密度派生');
  assert.equal(r.html, render({ fontScale: 1.2, ratio: '16:9', density: 'compact', fontSizes: { body: 40, h1: 80 } }).html);
});

test('FP5 解析与边界：CLI --font-size 格式校验、未知部件与越界拒绝', () => {
  assert.deepEqual(parseFontSizeArgs(['body=36,table=28', 'h1=64']), { body: 36, table: 28, h1: 64 });
  assert.equal(parseFontSizeArgs([]), undefined);
  for (const bad of ['body', 'body=abc', 'body=7', 'body=201', 'unknown=30']) {
    assert.throws(() => parseFontSizeArgs([bad]), /--font-size/, `应拒绝 ${bad}`);
  }
  for (const v of [7, 201, NaN, '30', undefined]) {
    assert.throws(() => applyOverrides(base, { fontSizes: { body: v } }), /字号部件 body/, `应拒绝 ${v}`);
  }
  assert.throws(() => applyOverrides(base, { fontSizes: { bogus: 30 } }), /未知字号部件/);
  const cli = spawnSync(process.execPath, ['dist/cli.js', 'render', 'examples/demo.md', '--font-size', 'body=7', '-o', '/tmp/tf-fp-bad'],
    { cwd: ROOT, encoding: 'utf-8' });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr + cli.stdout, /--font-size body 须在 8\.\.200px/);
});

test('FP6 Studio ⇄ CLI 同构：归一化白名单、等价命令、摘要、非法留 notes', () => {
  const st = normalizeState({ fontSizes: { body: 40, table: 24 } });
  assert.deepEqual(st.fontSizes, { body: 40, table: 24 });
  assert.deepEqual(stateToOptions(st).fontSizes, { body: 40, table: 24 });
  assert.match(stateToCli(st), /--font-size "?body=40,table=24"?/);
  assert.ok(summarize(st).some((s) => s.includes('部件字号 2 项')));
  const bad = normalizeState({ fontSizes: { body: 500, bogus: 30, h1: 60 } });
  assert.deepEqual(bad.fontSizes, { h1: 60 });
  assert.ok(bad.__tfNotes?.some((n) => n.includes('字号部件 body 超出范围')));
  assert.ok(bad.__tfNotes?.some((n) => n.includes('未知字号部件')));
});

test('FP7 端到端：Studio preview 回传实际字号表，单部件覆盖与 CLI 一致，页面含 30 项输入', async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const r = await fetch(baseUrl + '/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: SAMPLE, state: { fontSizes: { body: 44, table: 20 } } }),
    });
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.fontSizes.body, 44);
    assert.equal(d.fontSizes.table, 20);
    assert.equal(d.fontSizes.code, defaultSizes(base).code, '未覆盖部件保持默认');
    assert.match(d.cli, /--font-size/);
    assert.ok(d.summary.some((s) => s.includes('部件字号 2 项')));
    const html = Buffer.from(d.html[0], 'base64').toString('utf-8');
    assert.match(html, /p \{ font-size:44px/);
    assert.match(html, /\.table-slot table \{[^}]*font-size:20px/);

    const page = await (await fetch(baseUrl + '/')).text();
    assert.equal((page.match(/class="fs-in"/g) || []).length, 30, '页面应含 30 个部件字号输入框');
    assert.match(page, /id="btnFontSizeClear"/);
  } finally {
    server.close();
  }
});
