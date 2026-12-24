// v2.5.1 候选：生成物全局字号倍率（--font-scale / Studio 字号滑块）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applyOverrides } from '../dist/design/override.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { buildHTML } from '../dist/renderer.js';
import { normalizeState, stateToOptions, stateToCli, summarize } from '../dist/studio-options.js';
import { createStudioServer } from '../dist/studio.js';

const ROOT = process.cwd();
const base = loadTheme('editorial');

// 覆盖标题 / 正文 / 引用 / 表格 / 指令块 / 脚注 / 代码 / 页眉页脚的样本
const SAMPLE = [
  '# 全局字号倍率验收文档',
  '',
  '这是一段正文，用来观察正文字号与分页重算。',
  '',
  '> 一句引用，字号来自正文加两像素。',
  '',
  '| 列一 | 列二 |',
  '| --- | --- |',
  '| 甲 | 乙 |',
  '',
  ':::stat 87%',
  '一句话说明这个数字',
  '来源：口径与样本',
  ':::',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  '脚注引用[^1]。',
  '',
  '[^1]: 脚注正文。',
  '',
].join('\n');

const fontSizes = (html) => [...html.matchAll(/font-size:(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));

test('FS1 默认零影响：不传与 =1 的字阶、HTML 逐字节一致', () => {
  const a = applyOverrides(base, {});
  const b = applyOverrides(base, { fontScale: 1 });
  assert.deepEqual(a.token.type.scale, base.type.scale);
  assert.deepEqual(b.token.type.scale, base.type.scale);
  assert.deepEqual(b.notes, [], '=1 不应产生字号倍率 note');
  const { plan: pa, token: ta } = compileToPlan(SAMPLE, a.token, 'x.md');
  const { plan: pb, token: tb } = compileToPlan(SAMPLE, b.token, 'x.md');
  const ha = buildHTML(pa.pages[0], ta, 1, pa.pages.length, 1);
  const hb = buildHTML(pb.pages[0], tb, 1, pb.pages.length, 1);
  assert.equal(ha, hb);
});

test('FS2 全字号同源缩放：type.scale 逐项 round(base*f)，CSS 无残留旧字号', () => {
  const f = 1.2;
  const { token, notes } = applyOverrides(base, { fontScale: f });
  assert.deepEqual(token.type.scale, base.type.scale.map((n) => Math.round(n * f)));
  assert.equal(token.space.cardPadding, base.space.cardPadding, '字号倍率不得改动留白');
  assert.equal(token.type.lineHeight, base.type.lineHeight, '字号倍率不得改动行高');
  assert.ok(notes.some((n) => n.includes('字号倍率')), '缩放须留痕（不静默）');

  const { plan, token: docToken } = compileToPlan(SAMPLE, token, 'x.md');
  const html = buildHTML(plan.pages[0], docToken, 1, plan.pages.length, 1);
  const sizes = new Set(fontSizes(html));
  assert.ok(sizes.size > 0, '应产出字号声明');
  const baseSizes = new Set(fontSizes(buildHTML(
    compileToPlan(SAMPLE, base, 'x.md').plan.pages[0],
    compileToPlan(SAMPLE, base, 'x.md').token, 1, 1, 1,
  )));
  assert.equal(sizes.has(base.type.scale[2]), false, '放大后不应残留原正文字号');
  assert.ok([...sizes].some((v) => v > base.type.scale[2]), '应出现放大后的正文字号');
  assert.equal(baseSizes.has(base.type.scale[2]), true);
});

test('FS3 估算与实绘同源：字号放大后页数/块高单调变化', () => {
  const small = applyOverrides(base, { fontScale: 0.8 }).token;
  const large = applyOverrides(base, { fontScale: 1.6 }).token;
  const { plan: ps } = compileToPlan(SAMPLE, small, 'x.md');
  const { plan: pl } = compileToPlan(SAMPLE, large, 'x.md');
  assert.ok(pl.pages.length >= ps.pages.length, '放大字号后页数不应减少');
  assert.ok(pl.pages.length > ps.pages.length, '0.8 → 1.6 应触发分页重算');
  // 同一 docToken 同时供估算(plan)与实绘(buildHTML)，字号必然同源
  const h = buildHTML(pl.pages[0], pl.pages[0][0] ? compileToPlan(SAMPLE, large, 'x.md').token : large, 1, pl.pages.length, 1);
  assert.ok(fontSizes(h).includes(large.type.scale[2]), '实绘字号与估算 token 一致');
});

test('FS4 正交组合可复现：--ratio + --density + --font-scale 双次逐字节一致', () => {
  const run = () => {
    const t = applyOverrides(base, { ratio: '16:9', density: 'compact', fontScale: 1.2 }).token;
    const { plan, token } = compileToPlan(SAMPLE, t, 'x.md');
    return plan.pages.map((slots, i) => buildHTML(slots, token, i + 1, plan.pages.length, 1)).join('\n');
  };
  assert.equal(run(), run());
  // 字号倍率与画幅/密度正交连乘：同样组合下，带 1.2 的字阶恰为不带者的 ×1.2（逐项取整）
  const withoutFs = applyOverrides(base, { ratio: '16:9', density: 'compact' }).token;
  const combo = applyOverrides(base, { ratio: '16:9', density: 'compact', fontScale: 1.2 }).token;
  assert.deepEqual(combo.type.scale, withoutFs.type.scale.map((n) => Math.max(1, Math.round(n * 1.2))));
  assert.notEqual(combo.canvas.height, base.canvas.height, '组合仍须应用画幅');
  assert.equal(combo.space.cardPadding, withoutFs.space.cardPadding, '字号倍率不得叠加改动留白');
});

test('FS5 边界与非法值：0.6/2.0 通过，越界/NaN/字符串拒绝且中文报错', () => {
  for (const f of [0.6, 2.0]) {
    assert.deepEqual(applyOverrides(base, { fontScale: f }).token.type.scale, base.type.scale.map((n) => Math.round(n * f)));
  }
  for (const f of [0.59, 2.01, 0, -1, NaN, Infinity, 'abc']) {
    assert.throws(() => applyOverrides(base, { fontScale: f }), /--font-scale 须在 0\.6\.\.2\.0/, `应拒绝 ${f}`);
  }
  // CLI 非法值同样报中文错
  const cli = spawnSync(process.execPath, ['dist/cli.js', 'render', 'examples/demo.md', '--font-scale', '9', '-o', '/tmp/tf-fs-bad'],
    { cwd: ROOT, encoding: 'utf-8' });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr + cli.stdout, /--font-scale 须在 0\.6\.\.2\.0/);
});

test('FS6 Studio ⇄ CLI 同构：归一化 / 选项 / 等价命令 / 摘要', () => {
  const st = normalizeState({ fontScale: 1.25 });
  assert.equal(st.fontScale, 1.25);
  assert.equal(stateToOptions(st).fontScale, 1.25);
  assert.match(stateToCli(st), /--font-scale 1\.25/);
  assert.ok(summarize(st).some((s) => s.includes('字号 125%')));

  // 默认 =1 不写多余参数；非法值丢弃并留 notes（不静默）
  assert.equal(stateToCli(normalizeState({ fontScale: 1 })).includes('--font-scale'), false);
  const bad = normalizeState({ fontScale: 9 });
  assert.equal(bad.fontScale, undefined);
  assert.ok(bad.__tfNotes?.some((n) => n.includes('字号倍率超出范围')));
});

test('FS7 端到端：Studio /api/preview 与等价 CLI 字号一致，页面含字号滑块', async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const r = await fetch(baseUrl + '/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: SAMPLE, state: { fontScale: 1.3 } }),
    });
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.match(d.cli, /--font-scale 1\.3/);
    assert.ok(d.summary.some((s) => s.includes('字号 130%')));
    const html = Buffer.from(d.html[0], 'base64').toString('utf-8');
    const { token: cliToken } = applyOverrides(base, { fontScale: 1.3 });
    assert.ok(fontSizes(html).includes(cliToken.type.scale[2]), '预览字号与 CLI 同参一致');

    const page = await (await fetch(baseUrl + '/')).text();
    assert.match(page, /id="fontScale"[^>]*min="60"[^>]*max="200"/, '页面应含 60–200% 字号滑块');
    assert.match(page, /id="btnFontScaleReset"/);
  } finally {
    server.close();
  }
});
