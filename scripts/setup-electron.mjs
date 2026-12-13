#!/usr/bin/env node
// Electron 二进制按需安装。
//
// 为什么需要这个脚本：electron 这个 npm 包本身只有几 MB，但它的 postinstall 会去
// GitHub Releases 拉一个 ~100MB 的平台二进制。国内网络下这一步经常 ECONNRESET，
// 而且失败时 pnpm 会把整个 install 判为失败 —— 于是「只想跑 CLI / Studio」的人
// 被一个他根本用不到的 100MB 下载挡在门外。
//
// 所以 pnpm-workspace.yaml 里 electron 的构建脚本默认不放行（allowBuilds: false），
// pnpm install 只在几秒内装完纯 JS 依赖。真要用桌面版 / 打包时再跑：
//
//   pnpm setup:electron
//
// 镜像默认走 npmmirror（可用 ELECTRON_MIRROR 覆盖），失败自动换源重试。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_DIR = path.join(ROOT, 'node_modules', 'electron');
const DIST = path.join(PKG_DIR, 'dist');
const MARK = path.join(PKG_DIR, 'path.txt');

const checkOnly = process.argv.includes('--check');

function installed() {
  try {
    const exe = fs.readFileSync(MARK, 'utf-8').trim();
    return Boolean(exe) && fs.existsSync(path.join(DIST, exe));
  } catch {
    return false;
  }
}

function pkgVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf-8')).version;
  } catch {
    return null;
  }
}

function hint() {
  console.error(`
桌面版需要的 Electron 二进制还没下载。

这不是安装失败 —— 为了不让 100MB 的下载挡住 CLI 与 Studio，
pnpm install 默认不跑它的 postinstall。要跑桌面版，补一句：

  pnpm setup:electron

如果卡在下载（国内常见 ECONNRESET），换镜像：

  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ pnpm setup:electron

或者直接用浏览器界面，不需要 Electron：

  pnpm studio        # 起本地服务，浏览器里用，功能与桌面版一致
`);
}

if (!fs.existsSync(path.join(PKG_DIR, 'package.json'))) {
  if (checkOnly) {
    console.error('✗ 还没装依赖，先 pnpm install');
    process.exit(1);
  }
  console.error('✗ 找不到 node_modules/electron，先跑 pnpm install');
  process.exit(1);
}

if (installed()) {
  const v = pkgVersion();
  if (!checkOnly) console.log(`✓ Electron ${v} 已就绪（${DIST}）`);
  process.exit(0);
}

if (checkOnly) {
  hint();
  process.exit(1);
}

const mirrors = [
  process.env.ELECTRON_MIRROR,
  'https://npmmirror.com/mirrors/electron/',
  'https://github.com/electron/electron/releases/download/v${version}/',
].filter(Boolean);

let lastError = null;

for (const mirror of mirrors) {
  // 每个源试两次：ECONNRESET 多半是瞬时的，重试一次常常就过去了
  for (let attempt = 1; attempt <= 2; attempt++) {
    console.log(`→ 下载 Electron ${pkgVersion()}（源：${mirror}，第 ${attempt} 次）`);
    const r = spawnSync(process.execPath, ['install.js'], {
      cwd: PKG_DIR,
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_MIRROR: mirror },
      timeout: 15 * 60 * 1000,
    });
    if (installed()) {
      console.log(`✓ Electron ${pkgVersion()} 装好了`);
      process.exit(0);
    }
    lastError = r.error || new Error(`install.js 退出码 ${r.status}`);
    if (r.status === 0) break; // 成功但没落地，换源
  }
}

console.error(`
✗ Electron 二进制下载失败：${lastError?.message ?? '未知原因'}
${hint()}`);
process.exit(1);
