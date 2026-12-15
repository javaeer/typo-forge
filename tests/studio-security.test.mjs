// S1-S3 安全守卫回归测试：环回绑定 / Host·Origin 校验 / 会话令牌 / 请求体上限
// 直连用 Node fetch（无 Origin，视为可信本地进程），带 Origin 才强制令牌。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createStudioServer } = require(path.join(ROOT, 'dist/studio.js'));

function rawGet(port, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/api/config', method: 'GET', headers },
      (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b })); }
    );
    req.on('error', reject);
    req.end();
  });
}

test('S1 默认绑定环回地址（不暴露局域网）', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  assert.equal(server.address().address, '127.0.0.1');
  server.close();
});

test('S3 伪造 Host 被拒（DNS-rebinding 防线）', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const r = await rawGet(port, { Host: 'evil.example.com' });
  assert.equal(r.status, 403);
  assert.match(r.body, /仅允许本机访问/);
  server.close();
});

test('S3 本机直连无 Origin 放行（CLI/测试/verify 不受影响）', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const r = await rawGet(port, {});
  assert.equal(r.status, 200);
  server.close();
});

test('S3 恶意外站 Origin 被拒', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const res = await fetch(`http://127.0.0.1:${port}/api/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
    body: JSON.stringify({ markdown: '# x', state: {} }),
  });
  assert.equal(res.status, 403);
  server.close();
});

test('S3 合法 Origin 缺令牌被拒', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(base + '/api/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ markdown: '# x', state: {} }),
  });
  assert.equal(res.status, 403);
  server.close();
});

test('S3 页面注入会话令牌并包装 fetch', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  assert.match(page, /__TF_TOKEN\s*=\s*'[0-9a-f]{48}'/);
  assert.match(page, /window\.fetch\s*=/);
  assert.match(page, /X-TF-Token/);
  server.close();
});

test('S2 超大请求体被拦（413 或连接中断）', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const big = 'x'.repeat(9 * 1024 * 1024);
  let status = 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: big, state: {} }),
    });
    status = res.status;
  } catch { status = -1; } // req.destroy() 让 fetch 抛错，视为拦截成功
  assert.ok(status === 413 || status === -1, `实际 status=${status}`);
  server.close();
});

test('S4 主题保存 id 穿越被拒', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  const res = await fetch(`http://127.0.0.1:${port}/api/theme/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: '../../evil', state: {} }),
  });
  assert.equal(res.status, 400);
  server.close();
});
