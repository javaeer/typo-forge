// 老系统兼容通道：系统已装 Chrome 的发现与降级
//
// 守的是什么：macOS 10.15 上 Playwright 自带的 Chromium **装得上、路径也在、
// 一启动就崩**（二进制要求 macOS 14+）。如果这条路只有「找不到才兜底」，
// 老系统用户会拿到一个看起来装备齐全、实际永远出不了图的环境 —— 这是最坏的一种失败。
// 所以下面用例钉住两件事：① 能找到系统浏览器；② 找到但起不来时也会降级。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());

const { findSystemBrowser, findChromium, loadPlaywright, __resetBrowserCache } = require('../dist/bootstrap');

test('系统浏览器：探测不抛错，命中的路径必须真实存在', () => {
  const sys = findSystemBrowser();
  if (!sys) return; // 干净容器里可能真没装，跳过而不是失败
  assert.equal(typeof sys.name, 'string');
  assert.ok(sys.name.length > 0, '应给出可读名字，doctor 要展示');
  assert.equal(fs.existsSync(sys.path), true, `探测结果 ${sys.path} 必须存在`);
});

test('系统浏览器：环境变量仍然压过一切探测', async () => {
  __resetBrowserCache();
  const fake = path.join(ROOT, 'examples', 'demo.md');
  const old = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  process.env.PLAYWRIGHT_CHROMIUM_PATH = fake;
  try {
    const pw = await loadPlaywright();
    assert.ok(pw);
    assert.equal(findChromium(pw), fake, '显式指定必须优先于系统浏览器');
  } finally {
    if (old === undefined) delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
    else process.env.PLAYWRIGHT_CHROMIUM_PATH = old;
    __resetBrowserCache();
  }
});

test('降级：自带 Chromium 启动失败时自动改用系统浏览器并真的出图', () => {
  const sys = findSystemBrowser();
  if (!sys) return; // 没有系统浏览器就无从降级

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-fallback-'));
  // 一个「存在、可执行、但一跑就退」的假 Chrome：模拟二进制在老系统上加载不了
  const fake = path.join(tmp, process.platform === 'win32' ? 'fake-chrome.exe' : 'fake-chrome');
  fs.writeFileSync(fake, '#!/bin/sh\nexit 1\n');
  fs.chmodSync(fake, 0o755);

  const script = `
    const { launchBrowser } = require('./dist/renderer');
    (async () => {
      const b = await launchBrowser();
      const p = await b.newPage();
      await p.setContent('<h1 id="x">fallback</h1>');
      const t = await p.textContent('#x');
      await b.close();
      console.log('FALLBACK_OK ' + t);
    })().catch((e) => { console.error('FALLBACK_FAIL ' + (e && e.message)); process.exit(1); });
  `;

  const r = spawnSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 120_000,
    env: { ...process.env, PLAYWRIGHT_CHROMIUM_PATH: fake },
  });

  assert.equal(r.status, 0, `降级后应能出图，实际：${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /FALLBACK_OK fallback/, '内容必须真的渲染出来，不能只是没报错');
  assert.match(r.stderr, /改用系统/, '降级要留痕，不能静默换引擎');
});
