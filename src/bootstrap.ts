// 浏览器自举：让「装完就能用」成立（施工图 §21.2）
//
// 为什么需要这一层：
//   playwright 放在 optionalDependencies —— 受限网络下装不上，但不该拖垮整个包的安装；
//   chromium 约 150MB —— 即便 playwright 装上了，浏览器本体也未必下载过。
//   所以渲染前必须有一条「检测 → 引导 → 下载 → 重试」的通路，失败时给中文出路而不是抛栈。
//
// 关键约束（施工图坑 21-b）：
//   自举只在**第一次真正渲染**时触发，绝不在 `typoforge studio` 启动时触发。
//   用户开 Studio 只是想看看界面，不该被迫等三分钟下浏览器。
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

export type PlaywrightModule = typeof import('playwright');

export interface BrowserOk {
  ok: true;
  /** 命中路径；undefined 表示交给 playwright 按默认位置启动 */
  executablePath?: string;
}

export interface BrowserFail {
  ok: false;
  reason: 'no-module' | 'download-failed' | 'timeout';
  message: string;
}

export type BrowserStatus = BrowserOk | BrowserFail;

/**
 * 缺引擎时的专用错误。上层可以靠 `name` 判断并给出非栈式提示，
 * 而不是把 playwright 的英文堆栈直接倒给用户。
 */
export class BrowserUnavailableError extends Error {
  readonly reason: BrowserFail['reason'];
  constructor(status: BrowserFail) {
    super(status.message);
    this.name = 'BrowserUnavailableError';
    this.reason = status.reason;
  }
}

/** 下载超时：施工图 §21.2 定为 300s，超时直接 kill，不让用户干等。
 *  环境变量可覆盖 —— CI 里需要快速失败，测试里需要可控。 */
const DOWNLOAD_TIMEOUT_MS = Number(process.env.TYPORFORGE_DOWNLOAD_TIMEOUT || 300_000);

/** 国内加速：playwright 官方下载源在部分网络下极慢，默认走 npmmirror */
const DEFAULT_MIRROR = 'https://npmmirror.com/mirrors/playwright';

let pwCache: PlaywrightModule | null = null;
let pwError: string | null = null;
/** 本进程内已确认可用，后续 launch 不再重复扫描磁盘 */
let resolved: BrowserStatus | null = null;

/** 动态加载 playwright：模块缺失时返回 null，绝不抛错（否则 import 期就崩） */
export async function loadPlaywright(): Promise<PlaywrightModule | null> {
  if (pwCache) return pwCache;
  if (pwError) return null;
  try {
    pwCache = (await import('playwright')) as PlaywrightModule;
    return pwCache;
  } catch (e) {
    // 静默：错误不在这里抛，收进 pwError 交给调用方统一报错（附自举建议），
    // 在这里抛只会得到一坨 require 栈。Node 的 MODULE_NOT_FOUND 会把整条栈塞进 message，
    // 对用户是纯噪音，只留第一行「Cannot find module 'playwright'」。
    const raw = e instanceof Error ? e.message : String(e);
    pwError = raw.split(/\r?\n\s*Require stack:/)[0].trim() || raw.split('\n')[0].trim();
    return null;
  }
}

/**
 * 自动发现可用的 Chromium，优先级：
 *   环境变量 → playwright 认定的默认路径 → 缓存目录扫描（跨平台，应对版本错配）
 * 从 renderer.ts 迁入，作为单一真源。
 */
export function findChromium(pw: PlaywrightModule): string | undefined {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  try {
    const expected = pw.chromium.executablePath();
    if (fs.existsSync(expected)) return expected;
  } catch {
    /* 静默：版本错配时 executablePath() 可能抛错，这里只是探测，继续扫缓存 */
  }

  const home = process.env.HOME || process.env.USERPROFILE || '';
  if (!home) return undefined;
  const cache =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Caches', 'ms-playwright')
      : process.platform === 'win32'
        ? path.join(home, 'AppData', 'Local', 'ms-playwright')
        : path.join(home, '.cache', 'ms-playwright');
  if (!fs.existsSync(cache)) return undefined;

  const rels =
    process.platform === 'darwin'
      ? [
          'chrome-headless-shell-mac-arm64/chrome-headless-shell',
          'chrome-headless-shell-mac-x64/chrome-headless-shell',
          'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        ]
      : process.platform === 'win32'
        ? [
            'chrome-headless-shell-win64/chrome-headless-shell.exe',
            'chrome-win/chrome.exe',
          ]
        : [
            'chrome-headless-shell-linux64/chrome-headless-shell',
            'chrome-linux/chrome',
            'chrome-linux64/chrome',
          ];

  // 版本号高的优先（playwright 升级后旧版本可能残留）
  for (const d of fs.readdirSync(cache).sort().reverse()) {
    if (!d.startsWith('chromium')) continue;
    for (const r of rels) {
      const c = path.join(cache, d, ...r.split('/'));
      if (fs.existsSync(c)) return c;
    }
  }
  return undefined;
}

/** playwright CLI 入口：优先包内 cli.js，退回 PATH 上的 playwright */
function resolvePlaywrightCli(): string | null {
  try {
    const pkg = require.resolve('playwright/package.json');
    const cli = path.join(path.dirname(pkg), 'cli.js');
    if (fs.existsSync(cli)) return cli;
  } catch {
    /* 静默：探测包位置，解析不到即视为不存在，由调用方走降级路径 */
  }
  return null;
}

/** 300000 → 「5 分钟」，别让用户读 0.001s 这种机器数字 */
function humanTimeout(): string {
  const sec = DOWNLOAD_TIMEOUT_MS / 1000;
  return sec >= 60 ? `${Math.round(sec / 60)} 分钟` : `${sec} 秒`;
}

function log(msg: string): void {
  process.stderr.write(msg + '\n');
}

/**
 * 下载 chromium。stdio 用 inherit —— playwright 的进度条靠 \r 原地刷新，
 * 用 pipe 转发会把进度条打成上百行（施工图坑 21-a）。
 */
function installChromium(): Promise<'ok' | 'failed' | 'timeout'> {
  const cli = resolvePlaywrightCli();
  if (!cli) return Promise.resolve('failed');

  const mirror = process.env.PLAYWRIGHT_DOWNLOAD_HOST || DEFAULT_MIRROR;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, 'install', 'chromium'], {
      stdio: 'inherit',
      env: { ...process.env, PLAYWRIGHT_DOWNLOAD_HOST: mirror },
    });

    let settled = false;
    const finish = (r: 'ok' | 'failed' | 'timeout') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };

    const timer = setTimeout(() => {
      log(`\n[typoforge] 下载超时，已中止（限 ${humanTimeout()}）。`);
      try {
        child.kill('SIGKILL');
      } catch {
        /* 静默：进程已自行退出，杀不掉不算异常，超时结论已记在 finish('timeout') 里 */
      }
      finish('timeout');
    }, DOWNLOAD_TIMEOUT_MS);

    child.on('error', () => finish('failed'));
    child.on('close', (code) => finish(code === 0 ? 'ok' : 'failed'));
  });
}

/** 缺浏览器时给的中文出路。不含栈信息，普通用户也能照做。 */
function missingGuide(): string {
  return [
    '缺少渲染引擎（Chromium），无法出图。',
    '',
    '三种解法，任选一种：',
    '  1. 让 typoforge 自动下载（约 150MB，只需一次）',
    '       npx playwright install chromium',
    '     国内网络可先设镜像：',
    '       export PLAYWRIGHT_DOWNLOAD_HOST=' + DEFAULT_MIRROR,
    '  2. 用系统已有的 Chrome / Edge',
    '       export PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome',
    '  3. 换一台已经装过浏览器的机器，或使用 Docker 镜像',
    '',
    '检查当前状态：typoforge doctor',
  ].join('\n');
}

/**
 * 确保浏览器可用。首次渲染时调用；成功结果在进程内缓存。
 * @param autoInstall 是否允许自动下载（默认 true；`typoforge doctor` 传 false）
 */
export async function ensureBrowser(autoInstall = true): Promise<BrowserStatus> {
  if (resolved) return resolved;

  const pw = await loadPlaywright();
  if (!pw) {
    const status: BrowserFail = {
      ok: false,
      reason: 'no-module',
      message: [
        '缺少 playwright 模块，无法出图。',
        '',
        '这通常是因为安装时跳过了可选依赖。补装：',
        '  npm install -g playwright',
        '',
        `底层原因：${pwError || 'unknown'}`,
      ].join('\n'),
    };
    resolved = status;
    return status;
  }

  const found = findChromium(pw);
  if (found) {
    resolved = { ok: true, executablePath: found };
    return resolved;
  }

  if (!autoInstall) {
    const status: BrowserFail = { ok: false, reason: 'download-failed', message: missingGuide() };
    return status;
  }

  log('[typoforge] 首次运行，正在下载渲染引擎 Chromium（约 150MB）…');
  log('[typoforge] 只需一次，之后每次出图都是秒级。中途 Ctrl+C 可取消。');
  const r = await installChromium();

  if (r === 'timeout') {
    const status: BrowserFail = {
      ok: false,
      reason: 'timeout',
      message: `下载超时（限 ${humanTimeout()}）。\n\n${missingGuide()}`,
    };
    return status; // 超时不写缓存：网络恢复后重试仍有机会成功
  }

  // 下载后重新探测：playwright 可能装到默认路径，也可能装到缓存目录
  const pw2 = (await loadPlaywright()) || pw;
  const after = r === 'ok' ? findChromium(pw2) : undefined;
  if (after) {
    resolved = { ok: true, executablePath: after };
    log('[typoforge] 渲染引擎就绪。');
    return resolved;
  }

  const status: BrowserFail = {
    ok: false,
    reason: 'download-failed',
    message: `自动下载失败。\n\n${missingGuide()}`,
  };
  resolved = status;
  return status;
}

/** 供测试重置进程内缓存（不改这两个变量，第二次调用会一直命中首次结果） */
export function __resetBrowserCache(): void {
  resolved = null;
  pwCache = null;
  pwError = null;
}
