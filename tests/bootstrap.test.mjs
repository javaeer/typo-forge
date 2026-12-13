// 分发层测试：动态加载 playwright / 浏览器自举 / 端口顺延 / 体检
//
// 这一组测试守的是一条产品底线：**装完之后不能崩**。
// v1.0 之前 renderer.ts 顶层 `import { chromium } from 'playwright'`，
// 而 playwright 在 devDependencies —— 干净安装后 require 这个文件直接 MODULE_NOT_FOUND。
// 下面的用例是防止有人把它改回静态导入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());

const { ensureBrowser, findChromium, loadPlaywright, __resetBrowserCache } = require('../dist/bootstrap');

test('分发型：renderer 不在模块顶层静态依赖 playwright', () => {
  const src = fs.readFileSync(path.join(ROOT, 'dist/renderer.js'), 'utf-8');
  // 顶层 require('playwright') 会让「没装 playwright」的机器连模块都加载不了
  const topLevel = src
    .split('\n')
    .filter((l) => !l.startsWith(' ') && !l.startsWith('\t'))
    .join('\n');
  assert.equal(
    /require\(["']playwright["']\)/.test(topLevel),
    false,
    'renderer.js 顶层又出现了 require("playwright")，干净安装会直接崩'
  );
});

test('分发型：bootstrap 能加载且不抛错', () => {
  const b = require('../dist/bootstrap');
  assert.equal(typeof b.ensureBrowser, 'function');
  assert.equal(typeof b.findChromium, 'function');
});

test('自举：PLAYWRIGHT_CHROMIUM_PATH 优先于一切探测', async () => {
  __resetBrowserCache();
  const fake = path.join(ROOT, 'examples', 'demo.md'); // 存在即可，不要求真是二进制
  const old = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  process.env.PLAYWRIGHT_CHROMIUM_PATH = fake;
  try {
    const pw = await loadPlaywright();
    assert.ok(pw, 'playwright 应可加载');
    assert.equal(findChromium(pw), fake);
  } finally {
    if (old === undefined) delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
    else process.env.PLAYWRIGHT_CHROMIUM_PATH = old;
    __resetBrowserCache();
  }
});

test('自举：缺引擎且禁止下载时给出中文出路，不去下载', async () => {
  // 把浏览器路径指到不存在的目录，模拟「没装过」的机器
  const saved = {
    path: process.env.PLAYWRIGHT_BROWSERS_PATH,
    home: process.env.HOME,
  };
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/tmp/typoforge-no-browser-here';
  process.env.HOME = '/tmp/typoforge-no-home';
  delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
  __resetBrowserCache();
  try {
    const st = await ensureBrowser(false);
    // HOME 被挪走只挡得住 playwright 的缓存目录；机器上真装过 Chrome 的话，
    // 「系统浏览器」这条兜底仍然会命中 —— 这正是 v2.0 想要的行为
    if (st.ok) {
      assert.equal(st.source, 'system', '缓存与 env 都被排除后，只可能来自系统浏览器');
      assert.equal(fs.existsSync(st.executablePath), true);
      return;
    }
    assert.equal(st.reason, 'download-failed');
    // 文案必须给出可执行动作，而不是英文堆栈
    assert.match(st.message, /playwright install chromium/, '应给出下载命令');
    assert.match(st.message, /PLAYWRIGHT_CHROMIUM_PATH/, '应给出用系统 Chrome 的出路');
    assert.equal(/Require stack/.test(st.message), false, '不该把 require 栈倒给用户');
  } finally {
    if (saved.path === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = saved.path;
    if (saved.home === undefined) delete process.env.HOME;
    else process.env.HOME = saved.home;
    __resetBrowserCache();
  }
});

test('自举：渲染环境本机可用时返回 ok 并给出路径', async () => {
  delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
  __resetBrowserCache();
  const st = await ensureBrowser(false);
  // 这个仓库的 CI 与开发机都装了浏览器；若某个环境确实没有，跳过而不是失败
  if (!st.ok) {
    assert.equal(st.reason, 'download-failed');
    return;
  }
  assert.ok(st.executablePath, 'ok 时应给出可执行路径');
  assert.equal(fs.existsSync(st.executablePath), true, '给出的路径必须真实存在');
});

test('体检：doctor 是纯诊断，不在检测阶段触发下载', async () => {
  const saved = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/tmp/typoforge-no-browser-here';
  delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
  process.env.HOME = '/tmp/typoforge-no-home';
  __resetBrowserCache();
  const t0 = Date.now();
  try {
    const st = await ensureBrowser(false);
    // 有系统浏览器时 ok 是正常结果，但来源必须是 system —— 缓存和 env 都已经被屏蔽
    if (st.ok) assert.equal(st.source, 'system');
    else assert.equal(st.reason, 'download-failed');
    // 若它偷偷下载，这一步会远超 2 秒（150MB）
    assert.ok(Date.now() - t0 < 2000, 'ensureBrowser(false) 不应触发下载');
  } finally {
    if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = saved;
    delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
    __resetBrowserCache();
  }
});
