// Studio 图片上传：工作根切换后路径必须跟着走
//
// 这条链子之前断在两处，任何一处都能让「上传图片 → 写进 Markdown → 出图」永远失败：
//   ① UPLOAD_DIR 在模块加载时用当时的 ROOT 算好就成了常量，setStudioRoot() 换了根也不跟着换；
//   ② resolveImages() 只拿 baseDir / cwd 找图，Studio 的工作根不在其中。
// 桌面版每次启动都会切工作根到「文稿/TypoForge」，于是这两个 bug 在桌面版上是 100% 触发。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const { setStudioRoot, createStudioServer } = require('../dist/studio');
const { compileToPlan, loadTheme } = require('../dist/compiler');

const OLD_ROOT = process.cwd();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function post(port, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'content-length': body.length } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

test('上传：文件落在切换后的工作根，不在进程启动目录', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-studio-root-'));
  setStudioRoot(work);
  let server;
  try {
    server = createStudioServer();
    const port = await server.listen(0);
    const r = await post(port, '/api/upload?name=cover.png', PNG);
    assert.equal(r.status, 200, r.body);
    const rel = JSON.parse(r.body).path;
    assert.ok(!path.isAbsolute(rel), '上传按契约返回相对工作根的路径（等价命令、状态归一化都认它）');
    const atWork = path.join(work, rel);
    assert.equal(fs.existsSync(atWork), true, `上传文件应在工作根下：${atWork}`);
    assert.equal(path.dirname(atWork), path.join(work, '.studio', 'uploads'));
  } finally {
    if (server?.server) server.server.close();
    setStudioRoot(OLD_ROOT);
  }
});

test('上传后写进 Markdown：编译期能在工作根里找到这张图', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-studio-img-'));
  setStudioRoot(work);
  let server;
  try {
    server = createStudioServer();
    const port = await server.listen(0);
    const r = await post(port, '/api/upload?name=photo.png', PNG);
    assert.equal(r.status, 200, r.body);
    const rel = JSON.parse(r.body).path;

    // Studio 打开的是工作根下的 notes/a.md —— 上传路径相对工作根，不相对 notes/
    const notes = path.join(work, 'notes');
    fs.mkdirSync(notes, { recursive: true });
    const md = `![题注](${rel})\n`;
    const { ir } = compileToPlan(md, loadTheme('editorial'), 'a.md', { baseDir: notes, roots: [work] });
    const img = ir.blocks.find((b) => b.type === 'image');
    assert.ok(img, '应解析出 image 块');
    assert.match(img.image.uri, /^data:image\/png;base64,/, '上传的图必须被内联');

    // 同一张上传图也要能当纸张背景：那条路走 imageToDataUri → path.resolve，
    // 只认绝对路径，工作根本进不去。
    const { buildHTML } = require('../dist/renderer');
    const token = loadTheme('editorial');
    token.paper = { kind: 'image', image: rel, fit: 'cover' };
    const html = buildHTML([], token, 1, 1, 1);
    assert.match(html, /background-image:url\("data:image\/png;base64,/, '背景图必须真的内联进 CSS');
  } finally {
    if (server?.server) server.server.close();
    setStudioRoot(OLD_ROOT);
  }
});
