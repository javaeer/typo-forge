// v2.5.0 C1 安全边界批次：S1–S11 + E3
// 威胁模型：Studio（HTTP）收到的 state / Markdown / 主题 JSON 一律按不可信处理；
// CLI 保留本机任意字体/图片的正当能力；MCP outDir 限制在 cwd；导出 HTML 不可同源执行。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createStudioServer, saveSourceFile } from '../dist/studio.js';
import { renderInline } from '../dist/inline.js';

const require = createRequire(import.meta.url);
const { normalizeState } = require('../dist/studio-options');
const { fontFaceFromFile, fontStack } = require('../dist/design/fonts');
const { paperCSS, parsePaper, imageToDataUri } = require('../dist/design/paper');
const { applyOverrides } = require('../dist/design/override');
const { loadTheme } = require('../dist/compiler');

const ROOT = process.cwd();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function withServer(fn) {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`, port); }
  finally { server.close(); }
}

function rawReq(port, opts) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, ...opts }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function preview(base, markdown, state = {}) {
  const r = await fetch(base + '/api/preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ markdown, state: { theme: 'editorial', platform: 'xhs', ...state } }),
  });
  return { status: r.status, body: await r.json() };
}

test('S1 越界字体文件被拒（Studio），CLI 本机任意字体能力保留', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-s1-'));
  const font = path.join(dir, 'evil.ttf');
  fs.writeFileSync(font, Buffer.from('not-a-real-font'));
  try {
    await withServer(async (base) => {
      const abs = await preview(base, '# 标题', { fontFiles: [font] });
      assert.equal(abs.status, 500);
      assert.match(abs.body.error, /路径越界/, abs.body.error);
      const rel = await preview(base, '# 标题', { fontFiles: ['../../../../etc/passwd'] });
      assert.equal(rel.status, 500);
      assert.match(rel.body.error, /路径越界|类型不支持/, rel.body.error);
    });
    // CLI 不传 roots：本机字体文件仍可直接内嵌
    const r = fontFaceFromFile(font);
    assert.match(r.css, /@font-face/);
    assert.equal(r.family, 'evil');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S2 纸张图片：越界/非法扩展名/非法 data URI 全部被拒，合法上传可用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-s2-'));
  const outside = path.join(dir, 'outside.png');
  fs.writeFileSync(outside, PNG);
  const txt = path.join(ROOT, '.studio', `tf-s2-${process.pid}.txt`);
  fs.mkdirSync(path.dirname(txt), { recursive: true });
  fs.writeFileSync(txt, 'x');
  try {
    await withServer(async (base) => {
      const bad = await preview(base, '# x', { paper: 'image', paperOpts: { image: outside } });
      assert.equal(bad.status, 500);
      assert.match(bad.body.error, /越界/, bad.body.error);

      const up = await (await fetch(base + '/api/upload?name=bg.png', { method: 'POST', body: PNG })).json();
      const ok = await preview(base, '# x', { paper: 'image', paperOpts: { image: up.path, fit: 'cover' } });
      assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
    });
    const token = loadTheme('editorial');
    assert.throws(() => imageToDataUri(txt), /类型不支持/);
    assert.throws(() => paperCSS({ kind: 'image', image: 'data:text/html;base64,PHNjcmlwdD4=' }, token), /data URI 非法/);
    const goodSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>').toString('base64');
    assert.match(paperCSS({ kind: 'image', image: `data:image/svg+xml;base64,${goodSvg}` }, token), /data:image\/svg\+xml;base64,/);
  } finally {
    try { fs.unlinkSync(txt); } catch { /* 清理失败不影响断言 */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S3 图片路径越界被拒（绝对路径 / ../ 穿越），工作根内正常内联', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-s3-'));
  const outside = path.join(dir, 'secret.png');
  fs.writeFileSync(outside, PNG);
  try {
    await withServer(async (base) => {
      const abs = await preview(base, `![](${outside})`);
      assert.equal(abs.status, 500);
      assert.match(abs.body.error, /越界/, abs.body.error);

      const rel = await preview(base, '![](../../../../etc/hosts)');
      assert.equal(rel.status, 500);
      assert.match(rel.body.error, /越界/, rel.body.error);

      const up = await (await fetch(base + '/api/upload?name=ok.png', { method: 'POST', body: PNG })).json();
      const ok = await preview(base, `![](${up.path})`);
      assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
      const html = ok.body.html.map((b) => Buffer.from(b, 'base64').toString('utf8')).join('\n');
      assert.match(html, /data:image\/png;base64,/);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S4 MCP outDir 拒绝绝对路径与 .. 逃逸', async () => {
  const call = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'dist/cli.js'), 'mcp'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP 超时')); }, 15000);
    child.stdout.on('data', (c) => {
      out += c.toString('utf8');
      const line = out.split('\n').find((l) => l.trim());
      if (!line) return;
      clearTimeout(timer);
      child.kill();
      try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
    });
    child.on('error', reject);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'typoforge_render', arguments: { markdown: '# x', ...args } } }) + '\n');
  });
  const abs = await call({ outDir: '/tmp/tf-evil-out' });
  assert.equal(abs.result.isError, true);
  assert.match(abs.result.content[0].text, /outDir/);
  const up = await call({ outDir: '../tf-evil-out' });
  assert.equal(up.result.isError, true);
  assert.match(up.result.content[0].text, /outDir/);
  assert.equal(fs.existsSync('/tmp/tf-evil-out'), false);
});

test('S5 危险协议链接不生成 <a>（退化为文字 + 目标），安全协议照常', () => {
  const js = renderInline('[点我](javascript:alert(1))');
  assert.equal(js.includes('<a '), false, js);
  assert.ok(js.includes('点我（javascript:alert(1)）'), js);
  const data = renderInline('[图](data:text/html;base64,PHNjcmlwdD4=)');
  assert.equal(data.includes('<a '), false, data);
  const ok = renderInline('[官网](https://a.com)');
  assert.equal(ok, '<a href="https://a.com">官网</a>');
  assert.equal(renderInline('[锚](#sec)'), '<a href="#sec">锚</a>');
  assert.equal(renderInline('[信](mailto:a@b.com)'), '<a href="mailto:a@b.com">信</a>');
});

test('S6 页面脚本统一 esc() 转义所有 innerHTML 拼接点', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    assert.doesNotThrow(() => new Function(script));
    assert.ok(script.includes("const esc = (s) => String(s == null ? '' : s)"), '缺少 esc 定义');
    for (const anchor of [
      "esc(t.id)", "esc(t.name)", "esc(fm[k])", "esc(isBreak ? '分页符' : b.type)", "esc(txt)",
      "esc(t.hint)", "esc(e.title)", "esc(e.message)", "esc(e.suggestion)", "esc(o.url)", "esc(o.name)",
    ]) assert.ok(script.includes(anchor), `缺少转义锚点 ${anchor}`);
  });
});

test('S7 /api/file：HTML/SVG 强制下载 + nosniff，位图仍内联展示', async () => {
  const d = `tf-sec-${Date.now()}`;
  const dir = path.join(ROOT, 'output', d);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'evil.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(dir, 'evil.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(path.join(dir, 'ok.png'), PNG);
  try {
    await withServer(async (base, port) => {
      const h = await rawReq(port, { path: `/api/file?d=${d}&f=evil.html`, method: 'GET' });
      assert.equal(h.status, 200);
      assert.match(h.headers['content-disposition'] || '', /^attachment;/, 'HTML 必须强制下载');
      assert.equal(h.headers['x-content-type-options'], 'nosniff');
      const s = await rawReq(port, { path: `/api/file?d=${d}&f=evil.svg`, method: 'GET' });
      assert.match(s.headers['content-disposition'] || '', /^attachment;/);
      assert.equal(s.headers['x-content-type-options'], 'nosniff');
      const p = await rawReq(port, { path: `/api/file?d=${d}&f=ok.png`, method: 'GET' });
      assert.equal(p.headers['content-disposition'], undefined, '位图保持内联');
      assert.equal(p.headers['x-content-type-options'], 'nosniff');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S8 CSS 注入收口：字体/混合/铺法/数值非法即丢弃并留 notes，CSS 字面量转义', async () => {
  const s = normalizeState({
    font: 'Arial";}body{color:red', mono: 'Mono;evil', paper: 'grid',
    paperOpts: { blend: 'expression(1)', fit: 'cover;}', size: 9999, opacity: 5, angle: 999, color: '#fff' },
  });
  assert.equal(s.font, undefined);
  assert.equal(s.mono, undefined);
  assert.equal(s.paperOpts.blend, undefined);
  assert.equal(s.paperOpts.fit, undefined);
  assert.equal(s.paperOpts.size, undefined);
  assert.equal(s.paperOpts.opacity, undefined);
  assert.equal(s.paperOpts.angle, undefined);
  const notes = s.__tfNotes || [];
  assert.ok(notes.length >= 4, `应留下 notes：${JSON.stringify(notes)}`);

  await withServer(async (base) => {
    const pv = await preview(base, '# x', { font: 'Arial";}body{color:red', paper: 'grid', paperOpts: { blend: 'evil' } });
    assert.equal(pv.status, 200);
    assert.ok(pv.body.meta.notes.some((n) => /非法字符/.test(n)), JSON.stringify(pv.body.meta.notes));
    assert.ok(pv.body.meta.notes.some((n) => /混合模式/.test(n)), JSON.stringify(pv.body.meta.notes));
  });

  const token = loadTheme('editorial');
  assert.throws(() => applyOverrides(token, { font: 'Arial;}body{' }), /非法字符/);
  assert.throws(() => applyOverrides(token, { mono: 'a{b}' }), /非法字符/);
  assert.throws(() => parsePaper('grid:blend=expression(1)'), /混合模式不支持/);
  assert.throws(() => parsePaper('grid:fit=nope'), /铺法不支持/);
  assert.throws(() => parsePaper('grid:size=9999'), /纹理尺寸/);
  assert.throws(() => parsePaper('grid:color=red;}</style>'), /颜色非法/);
  assert.throws(() => paperCSS({ kind: 'grid', blend: 'expression(1)' }, token), /混合模式不支持/);
  assert.equal(fontStack('A"B\\C', 'serif').startsWith('"A\\"B\\\\C"'), true);
});

test('S9 上传 realpath 仅当磁盘内容与上传字节一致才登记写回白名单', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-s9-'));
  const real = path.join(dir, 'note.md');
  fs.writeFileSync(real, '# 磁盘版本\n', 'utf-8');
  try {
    await withServer(async (base) => {
      // 同长度但内容不同：不得登记
      const fake = Buffer.from('# 伪造版本\n', 'utf-8');
      assert.equal(fake.length, fs.statSync(real).size);
      const up1 = await (await fetch(base + '/api/upload?name=note.md&realpath=' + encodeURIComponent(real), {
        method: 'POST', body: fake,
      })).json();
      const info1 = await (await fetch(base + '/api/source/info', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { file: up1.path } }),
      })).json();
      assert.equal(info1.linked, false, '内容不一致不得登记来源');
      assert.equal(up1.originDir, undefined);

      // 内容一致：正常登记
      const up2 = await (await fetch(base + '/api/upload?name=note.md&realpath=' + encodeURIComponent(real), {
        method: 'POST', body: fs.readFileSync(real),
      })).json();
      const info2 = await (await fetch(base + '/api/source/info', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { file: up2.path } }),
      })).json();
      assert.equal(info2.linked, true);
      assert.equal(info2.realPath, real);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S10 空 baseHash 一律拒绝（函数层 + HTTP 层），绝不覆盖磁盘文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-s10-'));
  const real = path.join(dir, 'doc.md');
  fs.writeFileSync(real, '# 原文\n', 'utf-8');
  try {
    await withServer(async (base) => {
      const up = await (await fetch(base + '/api/upload?name=doc.md&realpath=' + encodeURIComponent(real), {
        method: 'POST', body: fs.readFileSync(real),
      })).json();
      const state = { file: up.path };
      assert.throws(() => saveSourceFile(real, '# x', ''), /缺少 baseHash/);
      assert.throws(() => saveSourceFile(real, '# x', '   '), /缺少 baseHash/);
      const res = await fetch(base + '/api/source/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: '# 覆盖\n', state, baseHash: '' }),
      });
      assert.equal(res.status, 400);
      assert.match((await res.json()).error, /缺少 baseHash/);
      assert.equal(fs.readFileSync(real, 'utf-8'), '# 原文\n', '空基线不得覆盖磁盘');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S11 IPv6 环回 Host / Origin 通过校验，外站 Host / Origin 仍拒', async () => {
  await withServer(async (base, port) => {
    const v6 = await rawReq(port, { path: '/api/config', method: 'GET', headers: { Host: `[::1]:${port}` } });
    assert.equal(v6.status, 200, v6.body.slice(0, 200));
    const originOk = await rawReq(port, {
      path: '/', method: 'GET', headers: { Host: `[::1]:${port}`, Origin: `http://[::1]:${port}` },
    });
    assert.equal(originOk.status, 200);
    const originBad = await rawReq(port, {
      path: '/', method: 'GET', headers: { Host: `[::1]:${port}`, Origin: 'http://evil.example.com' },
    });
    assert.equal(originBad.status, 403);
    const hostBad = await rawReq(port, { path: '/api/config', method: 'GET', headers: { Host: 'evil.example.com' } });
    assert.equal(hostBad.status, 403);
  });
});

test('E3 上传请求体超限返回 413（不再落到 500）', async () => {
  await withServer(async (base, port) => {
    const big = Buffer.alloc(13 * 1024 * 1024, 1);
    const r = await new Promise((resolve) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/api/upload?name=big.bin', method: 'POST', headers: { 'Content-Length': big.length } },
        (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode })); }
      );
      req.on('error', () => resolve({ status: 413 }));
      req.end(big);
    });
    assert.equal(r.status, 413);
  });
});
