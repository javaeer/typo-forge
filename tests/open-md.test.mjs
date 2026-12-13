// 打开 MD 时自动加载同目录图片：桌面版真实路径桥 + 服务端来源映射
//
// 浏览器文件选择器只给 file.name，目录在那一关就丢了 —— 所以纯浏览器里这件事
// 原理上做不到。桌面版有 Electron 的 webUtils.getPathForFile，经 preload 暴露给页面，
// 上传 MD 时一并带上 realpath，服务端记住它的目录作为图片解析基准。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());
const { setStudioRoot, createStudioServer } = require('../dist/studio');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function call(port, p, body, json = true) {
  return new Promise((resolve, reject) => {
    const payload = json ? JSON.stringify(body) : body;
    const headers = json
      ? { 'Content-Type': 'application/json', 'content-length': Buffer.byteLength(payload) }
      : { 'content-length': Buffer.byteLength(payload) };
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

test('桌面版：选中的 MD 带着真实路径上传后，同目录图片自动内联', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-openmd-work-'));
  const notes = path.join(work, 'notes');
  fs.mkdirSync(notes, { recursive: true });
  const mdFile = path.join(notes, '文章.md');
  fs.writeFileSync(mdFile, '# 标题\n\n![题注](./配图.png)\n', 'utf-8');
  fs.writeFileSync(path.join(notes, '配图.png'), PNG);
  setStudioRoot(work);

  let server;
  try {
    server = createStudioServer();
    const port = await server.listen(0);

    // 前端在桌面版里会带上 preload 给的真实路径；state.file 本身仍是相对路径
    const up = await call(
      port,
      '/api/upload?name=' + encodeURIComponent(path.basename(mdFile)) + '&realpath=' + encodeURIComponent(mdFile),
      fs.readFileSync(mdFile),
      false
    );
    assert.equal(up.status, 200, up.body);
    const d = JSON.parse(up.body);
    assert.ok(!path.isAbsolute(d.path), '返回给 state.file 的仍须是相对路径');
    assert.equal(d.originDir, notes, '应把真实目录回带给前端展示');

    const pv = await call(port, '/api/preview', {
      markdown: '# 标题\n\n![题注](./配图.png)\n',
      state: { file: d.path, theme: 'editorial', platform: 'xhs' },
    });
    assert.equal(pv.status, 200, pv.body.slice(0, 400));
    const reply = JSON.parse(pv.body);
    const html = reply.html.map((b64) => Buffer.from(b64, 'base64').toString('utf-8')).join('\n');
    assert.match(html, /data:image\/png;base64,/, '同目录图片必须真的内联进预览');
  } finally {
    if (server?.server) server.server.close();
    setStudioRoot(ROOT);
  }
});

test('桌面通道：preload 暴露真实路径，且不给页面额外 Node 能力', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf-8');
  assert.match(src, /contextBridge\.exposeInMainWorld/, '必须经 contextBridge 暴露');
  assert.match(src, /webUtils\.getPathForFile/, '必须用 Electron 官方 API 取真实路径');
  assert.equal(/require\(["']fs["']\)/.test(src), false, '不能把 fs 透给页面');

  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf-8');
  assert.match(main, /preload:\s*path\.join\(__dirname,\s*['"]preload\.js['"]\)/, '主进程必须挂上 preload');
});
