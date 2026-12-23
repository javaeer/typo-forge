// B1：图片中文路径/名称全链路回归（问题 2）
// 覆盖：块级/行内图片解析 → 编译期内嵌 → Studio 上传保真与安全边界
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseMarkdown } from '../dist/parser.js';
import { renderInline } from '../dist/inline.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { createStudioServer } from '../dist/studio.js';

// 1x1 透明 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
);

function imageBlock(src, alt = '题注', title = '') {
  return parseMarkdown(`![${alt}](${src}${title ? ` "${title}"` : ''})\n`).blocks[0];
}

test('B1-1 块级图片：中文、空格、全角标点、尖括号包裹、URL 编码均无空格路径逐字节一致', () => {
  assert.equal(imageBlock('a.png').image.src, 'a.png');
  assert.equal(imageBlock('./图 片.png').image.src, './图 片.png');
  assert.equal(imageBlock('会宁人的年：初新·迎喜神.png').image.src, '会宁人的年：初新·迎喜神.png');
  assert.equal(imageBlock('<中文 目录/图 片（一）.png>').image.src, '中文 目录/图 片（一）.png');
  assert.equal(imageBlock('<含 空格.png>', '题注', '标题').image.src, '含 空格.png');
  assert.equal(imageBlock('%E4%B8%AD%E6%96%87%20%E5%9B%BE.png').image.src, '%E4%B8%AD%E6%96%87%20%E5%9B%BE.png');
  // 题注语义不变
  const withTitle = imageBlock('<含 空格.png>', '封面图', '图一');
  assert.equal(withTitle.text, '封面图');
});

test('B1-2 行内图片：<含空格路径> 与含空格路径均产出 data-src', () => {
  const a = renderInline('前文 ![图](<中文 目录/图 片.png>) 后文');
  assert.ok(a.includes('data-src="中文 目录/图 片.png"'), a);
  const b = renderInline('![图](会宁人的年：初新·迎喜神.png)');
  assert.ok(b.includes('data-src="会宁人的年：初新·迎喜神.png"'), b);
  const c = renderInline('![题注](<a b.png> "标题")');
  assert.ok(c.includes('data-src="a b.png"') && c.includes('title="标题"'), c);
});

test('B1-3 编译期内嵌：URL 编码、反斜杠、中文/空格/全角文件名都能找到并内嵌', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-b1-'));
  try {
    const names = [
      '纯中文名.png',
      '含 空格.png',
      '会宁人的年：初新·迎喜神.png',
      '繁體與emoji🎉.png',
    ];
    for (const n of names) fs.writeFileSync(path.join(dir, n), PNG);
    const md = names.map((n) => `![${n}](${encodeURIComponent(n)})\n`).join('\n');
    const t = loadTheme('editorial');
    const { plan } = compileToPlan(md, t, path.join(dir, 'doc.md'), { baseDir: dir });
    const imgs = plan.pages.flat().filter((s) => s.block.type === 'image');
    assert.equal(imgs.length, names.length);
    for (const s of imgs) assert.ok(s.block.image.uri?.startsWith('data:image/png;base64,'), s.block.image.src);
    // Windows 反斜杠 + 含空格子目录
    fs.mkdirSync(path.join(dir, '子目录'));
    fs.writeFileSync(path.join(dir, '子目录', '含 空格.png'), PNG);
    const win = compileToPlan('![x](子目录\\含 空格.png)\n', t, undefined, { baseDir: dir });
    assert.ok(win.plan.pages.flat().some((s) => s.block.type === 'image' && s.block.image.uri));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B1-4 Studio 上传保真 + 安全边界 + 中文 /api/file 可读', async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const base = `http://127.0.0.1:${port}`;
  const created = [];
  try {
    const cases = [
      ['中文 图 片.png', '中文 图 片.png'],
      ['会宁人的年：初新·迎喜神.png', '会宁人的年：初新·迎喜神.png'],
      ['繁體與emoji🎉.png', '繁體與emoji🎉.png'],
    ];
    for (const [name, expect] of cases) {
      const up = await (await fetch(base + '/api/upload?name=' + encodeURIComponent(name), {
        method: 'POST', body: PNG,
      })).json();
      assert.equal(up.savedName, expect, name);
      assert.equal(up.originalName, name);
      assert.equal(up.contentHash.length, 64);
      created.push(up.path);
      // 落盘内容与原始字节一致
      assert.ok(fs.readFileSync(up.path).equals(PNG));
    }
    // /api/file 的 f 参数中文经 encodeURIComponent 可正确 decode
    const outTest = path.join(process.cwd(), 'output', 'b1test');
    fs.mkdirSync(outTest, { recursive: true });
    fs.writeFileSync(path.join(outTest, '中文 图 片.png'), PNG);
    const got = await fetch(base + '/api/file?d=b1test&f=' + encodeURIComponent('中文 图 片.png'));
    assert.equal(got.status, 200);
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(PNG));
    fs.rmSync(outTest, { recursive: true, force: true });
    // 同名不同内容 → -2 后缀，不覆盖
    const up2 = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('中文 图 片.png'), {
      method: 'POST', body: Buffer.concat([PNG, Buffer.from('changed')]),
    })).json();
    assert.equal(up2.savedName, '中文 图 片-2.png');
    created.push(up2.path);
    // 同名同内容 → 幂等复用
    const up3 = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('中文 图 片.png'), {
      method: 'POST', body: PNG,
    })).json();
    assert.equal(up3.savedName, '中文 图 片.png');
    // 安全边界：穿越 / 隐藏 / 保留名 / 空名
    for (const bad of ['../evil.png', 'a/b.png', '.hidden', '..', 'CON', 'NUL.txt']) {
      const r = await fetch(base + '/api/upload?name=' + encodeURIComponent(bad), { method: 'POST', body: PNG });
      const d = await r.json();
      assert.equal(r.status, 200, bad);
      assert.equal(d.savedName.includes('/'), false, bad);
      assert.equal(d.savedName.includes('..'), false, bad);
      assert.equal(d.path.replace(/\\/g, '/').startsWith('.studio/uploads/'), true, bad);
      created.push(d.path);
    }
  } finally {
    for (const p of created) { try { fs.unlinkSync(p); } catch {} }
    server.close();
  }
});
