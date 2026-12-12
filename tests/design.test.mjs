// 设计系统测试：配方 / 色彩 / 纸张 / 覆盖层 / 字体
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const { deriveRecipe, validateRecipe, ARCHETYPES, DENSITY_IDS } = require('../dist/design/recipe');
const { hexToOklch, oklchToHex, contrastRatio, ensureContrast, derivePalette, isHex } = require('../dist/design/color');
const { paperCSS, parsePaper, PAPER_KINDS } = require('../dist/design/paper');
const { resolveCanvas, applyOverrides } = require('../dist/design/override');
const { fontStack, fontFaceFromFile } = require('../dist/design/fonts');
const { loadTheme } = require('../dist/compiler');

test('配方：全部原型×密度组合合法', () => {
  let n = 0;
  for (const a of Object.keys(ARCHETYPES)) {
    for (const d of DENSITY_IDS) {
      const r = deriveRecipe(a, d);
      assert.equal(validateRecipe(r).length, 0, `${a}/${d} 配方非法`);
      n++;
    }
  }
  assert.equal(n, Object.keys(ARCHETYPES).length * DENSITY_IDS.length);
});

test('配方：越界参数被校验拒绝', () => {
  const r = deriveRecipe('editorial', 'normal');
  r.typeRatio = 9;
  assert.ok(validateRecipe(r).length > 0, '越界 typeRatio 应被拒');
});

test('色彩：sRGB ↔ OKLCH 往返无损（容差 1/255）', () => {
  for (const hex of ['#C0392B', '#1E6F9F', '#F5F0E6', '#000000', '#FFFFFF']) {
    const [L, C, H] = hexToOklch(hex);
    const back = oklchToHex(L, C, H);
    const dr = Math.abs(parseInt(back.slice(1, 3), 16) - parseInt(hex.slice(1, 3), 16));
    const dg = Math.abs(parseInt(back.slice(3, 5), 16) - parseInt(hex.slice(3, 5), 16));
    const db = Math.abs(parseInt(back.slice(5, 7), 16) - parseInt(hex.slice(5, 7), 16));
    assert.ok(dr <= 1 && dg <= 1 && db <= 1, `${hex} → ${back} 偏差过大`);
  }
});

test('色彩：对比度计算符合 WCAG 基准', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
  assert.equal(Math.round(contrastRatio('#FFFFFF', '#FFFFFF')), 1);
});

test('色彩：低对比度会被自动提亮到达标', () => {
  const r = ensureContrast('#1A1A1A', '#111111', 4.5);
  assert.ok(r.adjusted, '应触发调整');
  assert.ok(contrastRatio(r.hex, '#111111') >= 4.5, '调整后仍未达标');
});

test('色彩：派生色板不与深色背景撞黑', () => {
  const p = derivePalette(0, 6);
  assert.equal(p.length, 6);
  for (const hex of p) {
    assert.ok(isHex(hex), `非法色值 ${hex}`);
    // 亮度必须拉开：不能全部贴近黑色
    const [L] = hexToOklch(hex);
    assert.ok(L > 0.25, `派生色 ${hex} 太暗（L=${L.toFixed(3)}）`);
  }
});

test('纸张：全部类型都能生成 CSS，且两次生成完全一致', () => {
  const token = loadTheme('editorial');
  for (const kind of PAPER_KINDS) {
    if (kind === 'solid') {
      assert.equal(paperCSS({ kind }, token), '', 'solid 应返回空串');
      continue;
    }
    if (kind === 'image') continue; // 需真实文件，单独测
    const css1 = paperCSS({ kind, size: 24 }, token);
    const css2 = paperCSS({ kind, size: 24 }, token);
    assert.ok(css1.length > 0, `${kind} 未生成 CSS`);
    assert.equal(css1, css2, `${kind} 生成不确定`);
    assert.ok(!/NaN|undefined/.test(css1), `${kind} 含非法值`);
  }
});

test('纸张：语法解析支持参数与非法输入报错', () => {
  const p = parsePaper('grid:size=32,color=#ddd');
  assert.equal(p.kind, 'grid');
  assert.equal(p.size, 32);
  assert.equal(p.color, '#ddd');
  assert.throws(() => parsePaper('unknownkind'), /未知纸张类型/);
  assert.throws(() => parsePaper('grid:nosuch=1'), /纸张参数未知/);
});

test('纸张：图片背景被 base64 内嵌（不依赖外部文件）', () => {
  const token = loadTheme('editorial');
  const tmp = path.join(os.tmpdir(), 'tf-paper-test.png');
  // 1x1 透明 PNG
  fs.writeFileSync(tmp, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001', 'hex'));
  const css = paperCSS({ kind: 'image', image: tmp, fit: 'cover' }, token);
  assert.ok(css.includes('data:image/png;base64,'), '图片未内嵌为 base64');
  fs.unlinkSync(tmp);
});

test('画幅：比例与尺寸解析正确', () => {
  assert.deepEqual(resolveCanvas('3:4'), { width: 1080, height: 1440, label: '3:4 → 1080x1440' });
  assert.equal(resolveCanvas('4:3').height, 810);
  assert.equal(resolveCanvas('1:1').height, 1080);
  assert.equal(resolveCanvas('9:16').height, 1920);
  assert.equal(resolveCanvas('16:9').height, 608);
  assert.equal(resolveCanvas(undefined, '2560x1440').width, 2560);
  assert.throws(() => resolveCanvas('7:3'), /未知比例/);
  assert.throws(() => resolveCanvas(undefined, 'abc'), /--size 格式/);
});

test('覆盖层：3:4 默认画幅不改变任何视觉参数（零副作用）', () => {
  const base = loadTheme('editorial');
  const { token } = applyOverrides(base, { ratio: '3:4' });
  assert.equal(token.space.cardPadding, base.space.cardPadding);
  assert.deepEqual(token.type.scale, base.type.scale);
});

test('覆盖层：配色覆盖会同步重算图表色板', () => {
  const base = loadTheme('editorial');
  const { token } = applyOverrides(base, { accent: '#1E6F9F' });
  assert.equal(token.color.accent, '#1E6F9F');
  assert.ok(Array.isArray(token.color.palette) && token.color.palette.length === 8, '色板未重算');
  assert.notDeepEqual(token.color.palette, base.color.palette);
});

test('覆盖层：非法色值明确报错', () => {
  const base = loadTheme('editorial');
  assert.throws(() => applyOverrides(base, { accent: 'blue' }), /需要 #RRGGBB/);
});

test('覆盖层：不修改传入的 token（纯函数）', () => {
  const base = loadTheme('editorial');
  const before = JSON.stringify(base);
  applyOverrides(base, { ratio: '1:1', accent: '#123456', paper: 'grid' });
  assert.equal(JSON.stringify(base), before, '入参被污染');
});

test('字体：回退栈包含用户字体与确定性兜底', () => {
  const s = fontStack('PingFang SC', 'serif');
  assert.ok(s.startsWith('"PingFang SC"'));
  assert.ok(s.includes('Noto Serif CJK SC'), '缺少兜底字体');
});

test('字体：不存在的字体文件明确报错', () => {
  assert.throws(() => fontFaceFromFile('/no/such/font.ttf'), /字体文件不存在/);
});
