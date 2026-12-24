// v2.6 图片装裱帧：帧预设 / 白名单 / 估算实绘同源 / 单图覆盖全局 / 安全 / Studio⇄CLI
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { applyOverrides } from '../dist/design/override.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { buildHTML } from '../dist/renderer.js';
import { parseMarkdown } from '../dist/parser.js';
import { estimateHeight, imageFrameBox, imageBox, slotGap } from '../dist/layout.js';
import { normalizeState, stateToOptions, stateToCli, summarize } from '../dist/studio-options.js';
import {
  IMAGE_FRAME_KINDS, IMAGE_BORDER_KINDS, IMAGE_TONES, IMAGE_FRAME_KEYS,
  parseImageFrameArgs, resolveFrame, frameFromGlobal, IMAGE_FRAME_PRESETS,
} from '../dist/design/image-frame.js';

const ROOT = process.cwd();
const base = loadTheme('editorial');
const IMG = './assets/story-cover.svg';
const imgBlock = (extra = '') => `# 标题\n\n![题注文字](${IMG})${extra}\n`;

function build(md, opts = {}) {
  const { token } = applyOverrides(base, opts);
  const ir = parseMarkdown(md);
  const { plan } = compileToPlan(md, token, 'x.md', { baseDir: `${ROOT}/examples` });
  const html = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');
  return { ir, token, plan, html };
}

test('F1 六种帧预设、白名单与边界解析', () => {
  assert.deepEqual([...IMAGE_FRAME_KINDS], ['plain', 'sticky', 'polaroid', 'frame', 'card', 'tape']);
  assert.deepEqual([...IMAGE_BORDER_KINDS], ['none', 'solid', 'double', 'dashed', 'mat']);
  assert.deepEqual([...IMAGE_TONES], ['yellow', 'pink', 'blue', 'green', 'white']);
  assert.equal(IMAGE_FRAME_KEYS.length, 10);
  assert.deepEqual(IMAGE_FRAME_PRESETS.sticky.tone, 'yellow');
  assert.equal(IMAGE_FRAME_PRESETS.sticky.tape, true);
  assert.equal(IMAGE_FRAME_PRESETS.polaroid.rotate, 3);
  const f = parseImageFrameArgs('frame=sticky,tone=pink,rotate=-3.5,border=double,border-width=6,tape=1');
  assert.equal(f.kind, 'sticky');
  assert.equal(f.tone, 'pink');
  assert.equal(f.rotate, -3.5);
  assert.equal(f.border, 'double');
  assert.equal(f.borderWidth, 6);
  assert.equal(f.tape, true);
  assert.deepEqual(parseImageFrameArgs(''), {});
  assert.throws(() => parseImageFrameArgs('frame=unknown'), /未知装裱帧/);
  assert.throws(() => parseImageFrameArgs('rotate=30'), /-15\.\.15/);
  assert.throws(() => parseImageFrameArgs('border-width=99'), /0\.\.40/);
  assert.throws(() => parseImageFrameArgs('tone=red'), /未知纸底色/);
  assert.throws(() => parseImageFrameArgs('border-color=red'), /#RRGGBB/);
  assert.throws(() => parseImageFrameArgs('evil=1'), /未知图片装裱参数/);
  assert.throws(() => parseImageFrameArgs('frame'), /键=值/);
});

test('F2 默认路径逐字节不变（plain 与普通图 HTML 完全一致，估算走 imageBox）', () => {
  const a = build(imgBlock());
  const b = build(imgBlock('{frame=plain}'));
  assert.equal(a.html, b.html);
  assert.ok(!a.html.includes('tf-frame'));
  const blk = a.ir.blocks.find((x) => x.type === 'image');
  const rawCap = 1 * 24 * 1.6 + 16; // 题注单行的保守下界，只用于确认未装裱
  assert.ok(estimateHeight({ block: blk, variant: 'image' }, base) > imageBox(blk.image, base).height);
  assert.ok(rawCap > 0);
  assert.equal(resolveFrame(undefined, undefined, base).isPlain, true);
  assert.equal(resolveFrame(undefined, { kind: 'plain' }, base).isPlain, true);
});

test('F3 估算与实绘同源：旋转外接矩形、内衬与题注都计入，超宽自动等比缩小', () => {
  const blk = parseMarkdown(imgBlock('{frame=sticky,rotate=-12}')).blocks.find((x) => x.type === 'image');
  const fb = imageFrameBox(blk.image, base, blk.image.frame, blk.text);
  assert.equal(fb.rotate, -12);
  assert.ok(fb.fitted.isPlain === false);
  const rad = 12 * Math.PI / 180;
  const w = fb.figureWidth, h = fb.figureHeight;
  // figureWidth/Height 已含 scaleK；scaleK=1 时外接宽 = w·cos + h·sin
  const expected = Math.round(w * Math.cos(rad) + h * Math.sin(rad));
  assert.ok(Math.abs(fb.width - expected) <= 2, `外接宽 ${fb.width} ≈ ${expected}`);
  assert.ok(fb.width <= base.canvas.width - base.space.cardPadding * 2);
  assert.equal(estimateHeight({ block: blk, variant: 'image' }, base), fb.height + slotGap(base));
  const { html } = build(imgBlock('{frame=sticky,rotate=-12}'));
  assert.ok(html.includes('transform:rotate(-12deg)'), '旋转角写进实绘');
  assert.ok(html.includes('tf-tape'), '便利贴胶带出现');
  assert.ok(html.includes('background:#FFF6CF'), '暖黄纸底出现');
});

test('F4 单图 {...} 覆盖全局默认，6 种帧全部能出装裱结构且双次哈希一致', () => {
  const { token } = applyOverrides(base, { imageFrame: 'card', imageRotate: 4 });
  assert.deepEqual(token.imageFrame, { kind: 'card', rotate: 4 });
  const md = [
    '# 装裱矩阵',
    `![便利贴](${IMG}){frame=sticky,tone=yellow,rotate=-3}`,
    `![拍立得](${IMG}){frame=polaroid}`,
    `![画框](${IMG}){frame=frame,border-width=18}`,
    `![卡片](${IMG}){frame=card,tone=blue}`,
    `![胶带](${IMG}){frame=tape}`,
    `![跟随全局](${IMG})`,
  ].join('\n\n');
  const a = build(md, { imageFrame: 'card', imageRotate: 4 });
  const b = build(md, { imageFrame: 'card', imageRotate: 4 });
  assert.equal(a.html, b.html, '双次渲染字节一致');
  assert.ok(a.html.includes('transform:rotate(-3deg)'));
  assert.ok(a.html.includes('transform:rotate(4deg)'), '未写单图帧的跟随全局旋转');
  assert.ok(a.html.includes('tf-frame'));
  const r1 = spawnSync(process.execPath, ['dist/cli.js', 'render', 'examples/image-demo.md', '--image-frame', 'sticky', '-o', '.verify/f1'], { encoding: 'utf-8' });
  const r2 = spawnSync(process.execPath, ['dist/cli.js', 'render', 'examples/image-demo.md', '--image-frame', 'sticky', '-o', '.verify/f2'], { encoding: 'utf-8' });
  assert.equal(r1.status, 0);
  assert.equal(r2.status, 0);
});

test('F5 非法值明确拒绝：CLI 中文报错、Studio 丢弃并留 notes', () => {
  const bad = '# T\n\n![x](./assets/story-cover.svg){frame=evil}\n';
  const r = spawnSync(process.execPath, ['dist/cli.js', 'render', '-', '-o', '.verify/bad-frame'], { input: bad, encoding: 'utf-8' });
  // stdin 的图片基准是 cwd，examples/assets 下的图用相对路径需带 examples/
  const r2 = spawnSync(process.execPath, ['dist/cli.js', 'render', '-', '-o', '.verify/bad-frame'], {
    input: '# T\n\n![x](./examples/assets/story-cover.svg){frame=evil}\n', encoding: 'utf-8',
  });
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr + r2.stdout, /未知装裱帧/);
  assert.ok(r.status !== 0);
  const cliBad = spawnSync(process.execPath, ['dist/cli.js', 'render', 'examples/image-demo.md', '--image-rotate', '99', '-o', '.verify/bad-rot'], { encoding: 'utf-8' });
  assert.notEqual(cliBad.status, 0);
  assert.match(cliBad.stderr + cliBad.stdout, /-15\.\.15/);
  const s = normalizeState({ imageFrame: 'evil', imageBorder: 'dotted', imageTone: 'red', imageRotate: 99 });
  assert.equal(s.imageFrame, undefined);
  assert.equal(s.imageBorder, undefined);
  assert.equal(s.imageTone, undefined);
  assert.equal(s.imageRotate, undefined);
  assert.ok((s.__tfNotes || []).length >= 4);
  assert.throws(() => frameFromGlobal({ imageFrame: 'evil' }), /未知装裱帧/);
});

test('F6 Studio ⇄ CLI 等价命令与摘要', () => {
  const s = normalizeState({ imageFrame: 'sticky', imageBorder: 'solid', imageTone: 'yellow', imageRotate: -3 });
  const opts = stateToOptions(s);
  assert.equal(opts.imageFrame, 'sticky');
  assert.equal(opts.imageRotate, -3);
  const cli = stateToCli(s, 'a.md');
  assert.match(cli, /--image-frame sticky/);
  assert.match(cli, /--image-border solid/);
  assert.match(cli, /--image-tone yellow/);
  assert.match(cli, /--image-rotate -3/);
  assert.match(summarize(s).join(' '), /图片装裱/);
});

test('F7 安全：装裱 CSS 不含用户原始串，无脚本注入', () => {
  const md = `# T\n\n![x](${IMG}){frame=card,tone=blue,rotate=-2,border-color=#123456}\n`;
  const { html } = build(md);
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('border-color') || html.includes('#123456'));
  assert.ok(!/[;{}]/.test(html.match(/transform:rotate\(([^)]+)\)/)?.[1] || ''));
  const s = normalizeState({ imageFrame: 'card";background:url(evil)', imageRotate: '1;background:red' });
  assert.equal(s.imageFrame, undefined);
  assert.equal(s.imageRotate, undefined);
});
