// 桌面二进制的「按需安装」是刻意设计，不是遗漏 —— 用测试把它钉住。
//
// 背景：electron 的 postinstall 会拉 ~100MB 二进制，国内经常 ECONNRESET。
// 而 CLI 与 Studio 用的是系统浏览器，根本不需要它。曾经因为它默认自动下载，
// 一句 `pnpm install && pnpm build && pnpm studio` 会卡 6 分半然后失败退出。
//
// 这条链路有三处容易被"好心"改回去，各自配一条断言。

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

test('pnpm install 不自动下载 Electron 二进制', () => {
  const cfg = read('pnpm-workspace.yaml');
  // 允许 `electron: false` 或完全不出现；不允许 true
  const m = cfg.match(/^\s*electron:\s*(true|false)\s*$/m);
  assert.ok(!m || m[1] === 'false', 'allowBuilds 里 electron 必须是 false，否则每次 install 都会拉 100MB');
  assert.ok(
    !/onlyBuiltDependencies:\s*\n\s*-\s*electron\b/.test(cfg),
    '旧写法 onlyBuiltDependencies 里也不能放 electron'
  );
});

test('桌面 / 打包脚本必须先确认二进制就绪', () => {
  const { scripts } = JSON.parse(read('package.json'));
  const mustCheck = ['electron', 'electron:dev', 'dist', 'dist:linux', 'dist:mac', 'dist:win'];
  const bad = mustCheck.filter((k) => {
    const s = scripts[k] || '';
    return !/setup-electron\.mjs/.test(s);
  });
  assert.deepStrictEqual(
    bad,
    [],
    `这些脚本没有经过 setup-electron.mjs，二进制缺失时只会得到一句英文报错：\n  ${bad.join('\n  ')}`
  );
});

test('CI 与发布流水线在打包前显式补二进制', () => {
  for (const f of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
    const src = read(f);
    assert.ok(/setup-electron\.mjs/.test(src), `${f} 打包前没有补 Electron 二进制，job 会以空壳包失败`);
    // 顺序：补二进制必须出现在 electron-builder 之前
    const iSetup = src.indexOf('setup-electron.mjs');
    const iBuild = src.indexOf('electron-builder');
    assert.ok(iSetup < iBuild, `${f} 里补二进制的步骤排在了打包之后`);
  }
});

test('README 告诉用户"只做 CLI / Studio 不需要 Electron"', () => {
  const md = read('README.md');
  assert.ok(/pnpm setup:electron/.test(md), 'README 没有提到 pnpm setup:electron，桌面版用户会卡在英文报错上');
  assert.ok(
    /不需要\s*Electron|不必装\s*Electron|不下载\s*Electron/.test(md),
    'README 没有说清「CLI / Studio 不需要 Electron」，这正是有人被 100MB 挡住的原因'
  );
});

test('setup 脚本可被 node 解析，且提供 --check 模式', () => {
  const file = path.join(ROOT, 'scripts', 'setup-electron.mjs');
  const code = fs.readFileSync(file, 'utf-8');
  assert.ok(code.includes('--check'), 'setup 脚本缺少 --check 模式，桌面命令没法在不下载的情况下提前拦截');
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf-8' });
  assert.equal(r.status, 0, `scripts/setup-electron.mjs 语法错误：\n${r.stderr}`);
});
