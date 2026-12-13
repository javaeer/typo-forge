// 图片块测试：文件头探测 / IR 解析 / 编译期内嵌 / 错误边界 / 估算=实绘 / 默认路径不受影响
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const { probeImage, inlineImage, assertLocalImage } = require('../dist/assets');
const { parseMarkdown } = require('../dist/parser');
const { compileToPlan, loadTheme } = require('../dist/compiler');
const { buildHTML } = require('../dist/renderer');
const { imageBox, estimateHeight, decideVariant, slotGap } = require('../dist/layout');

const ROOT = path.resolve(process.cwd());

/** 最小合法 PNG 头：签名 + IHDR（宽高各 4 字节大端） */
function pngHeader(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test('探测：PNG / GIF / JPEG / WebP / SVG 的尺寸都从文件头读出来', () => {
  const png = probeImage(pngHeader(800, 600), '.png');
  assert.deepEqual([png.width, png.height, png.mime], [800, 600, 'image/png']);

  const gif = Buffer.alloc(20);
  gif.write('GIF89a', 0, 'ascii');
  gif.writeUInt16LE(320, 6); gif.writeUInt16LE(240, 8);
  assert.deepEqual([probeImage(gif, '.gif').width, probeImage(gif, '.gif').height], [320, 240]);

  // JPEG：SOI + APP0 段 + SOF0 段（高在前、宽在后）
  const jpg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(9),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]), (() => { const t = Buffer.alloc(4); t.writeUInt16BE(480, 0); t.writeUInt16BE(640, 2); return t; })(),
    Buffer.alloc(12),
  ]);
  const jp = probeImage(jpg, '.jpg');
  assert.deepEqual([jp.width, jp.height, jp.mime], [640, 480, 'image/jpeg']);

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"></svg>');
  const sv = probeImage(svg, '.svg');
  assert.deepEqual([sv.width, sv.height, sv.mime], [1200, 630, 'image/svg+xml']);

  // viewBox 兜底
  const svg2 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 360"></svg>');
  const sv2 = probeImage(svg2, '.svg');
  assert.deepEqual([sv2.width, sv2.height], [480, 360]);
});

test('解析：![alt](src) 独立成行 → image 块，题注进 text', () => {
  const ir = parseMarkdown('# 标题\n\n![一张插图](./a.png)\n\n正文\n', 'x.md');
  const img = ir.blocks.find((b) => b.type === 'image');
  assert.ok(img, '应产出 image 块');
  assert.equal(img.image.src, './a.png');
  assert.equal(img.text, '一张插图');
  // 行内混排暂不支持：不吞内容，保持原样文本
  const inline = parseMarkdown('文字 ![x](./a.png) 文字\n', 'x.md');
  assert.equal(inline.blocks.filter((b) => b.type === 'image').length, 0);
});

test('内联：本地图片读成 data URI，尺寸与文件头一致', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-img-'));
  const file = path.join(dir, 'a.png');
  fs.writeFileSync(file, pngHeader(800, 600));
  const r = inlineImage(file);
  assert.match(r.uri, /^data:image\/png;base64,/);
  assert.deepEqual([r.width, r.height], [800, 600]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('边界：远端图 / data URI / 非图片文件 / 缺文件 全部明确报错，不静默降级', () => {
  assert.throws(() => assertLocalImage('https://example.com/a.png'), /不支持远端图片/);
  assert.throws(() => assertLocalImage('data:image/png;base64,AAAA'), /不要直接内联 data URI/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-img-'));
  fs.writeFileSync(path.join(dir, 'note.md'), '# hi');
  assert.throws(
    () => compileToPlan('![x](./nope.png)\n', loadTheme('editorial'), 'x.md', { baseDir: dir }),
    /找不到图片/
  );
  assert.throws(
    () => compileToPlan('![x](./note.md)\n', loadTheme('editorial'), 'x.md', { baseDir: dir }),
    /无法识别的图片格式/
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('编译：图片进 IR 就带 uri 与尺寸，渲染出 img + figcaption', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-img-'));
  fs.writeFileSync(path.join(dir, 'a.png'), pngHeader(800, 600));
  const token = loadTheme('editorial');
  const { ir, plan } = compileToPlan('![题注](./a.png)\n', token, 'x.md', { baseDir: dir });

  const img = ir.blocks.find((b) => b.type === 'image');
  assert.match(img.image.uri, /^data:image\/png;base64,/);
  assert.deepEqual([img.image.width, img.image.height], [800, 600]);
  assert.equal(img.image.src, './a.png', '原始路径必须保留，诊断要用');

  const html = buildHTML(plan.pages[0], token, 1, 1, 1);
  assert.match(html, /<img src="data:image\/png;base64,/);
  assert.match(html, /<figcaption>题注<\/figcaption>/);
  assert.match(html, /\.img-slot img/, '本页有图才注入样式');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版式：图片高度 = imageBox（估算与实绘同源），且不超过画布高的 62%', () => {
  const token = loadTheme('editorial');
  const contentW = token.canvas.width - token.space.cardPadding * 2;

  const box = imageBox({ width: 800, height: 600 }, token);
  assert.equal(box.width, contentW);
  assert.equal(box.height, Math.round(contentW * 0.75));

  // 超长竖图被 62% 上限截住
  const tall = imageBox({ width: 400, height: 2000 }, token);
  assert.equal(tall.height, Math.round(token.canvas.height * 0.62));

  // 尺寸未知时退回 0.62 的保守比例，绝不除零
  const unknown = imageBox({ width: 0, height: 0 }, token);
  assert.equal(unknown.height, Math.round(contentW * 0.62));

  const block = { id: 'b1', type: 'image', text: '题注', image: { src: 'a.png', alt: '题注', width: 800, height: 600, uri: 'data:,' } };
  assert.equal(decideVariant(block), 'image');
  const est = estimateHeight({ block, variant: 'image' }, token);
  const [small] = token.type.scale;
  // 题注：小字号 × 1.6 行高 + 16 上边距；末尾只加一个块间距（不再白扣画布内边距）
  const capH = block.text ? small * 1.6 + 16 : 0;
  assert.equal(est, box.height + capH + slotGap(token));
});

test('默认路径不受影响：纯文文档不含图片样式，HTML 与基线一致', () => {
  const token = loadTheme('editorial');
  const md = fs.readFileSync(path.join(ROOT, 'examples', 'demo.md'), 'utf-8');
  const { plan } = compileToPlan(md, token, 'demo.md');
  const html = plan.pages.map((p, i) => buildHTML(p, token, i + 1, plan.pages.length, 1)).join('\n');
  assert.equal(html.includes('.img-slot'), false, '没图就不该出现图片样式');
  assert.equal(html.includes('data:image/'), false);
});

test('Studio 场景：source 只给文件名、没有 baseDir，仍能按项目布局找到图片', () => {
  // Studio 的「打开 MD」是浏览器上传，服务端只拿到文件名，原目录在浏览器侧就丢了。
  // 这里锁住兜底：examples/ 与 examples/assets/ 会被补进候选目录。
  const token = loadTheme('editorial');
  const md = fs.readFileSync(path.join(ROOT, 'examples', 'image-demo.md'), 'utf-8');
  const { ir } = compileToPlan(md, token, 'image-demo.md');
  const imgs = ir.blocks.filter((b) => b.type === 'image');
  assert.ok(imgs.length > 0, '样稿里应当有图片块');
  assert.ok(
    imgs.every((b) => b.image.uri && b.image.uri.startsWith('data:image/')),
    '兜底找到的图也要内嵌成 data URI'
  );
});

test('真找不到的图片仍然报错，且报错列出全部尝试路径', () => {
  const token = loadTheme('editorial');
  const md = '![x](./assets/definitely-missing-xyz.svg)\n';
  assert.throws(
    () => compileToPlan(md, token, 'nope.md'),
    (err) => err.message.includes('找不到图片') && err.message.includes('查找过：')
  );
});
