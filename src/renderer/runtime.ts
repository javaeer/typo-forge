// ⑤ 渲染层 · 运行时（A2 拆分：浏览器 / 字体 / PDF / 分页截图）
// 这些函数有副作用（启动浏览器、读写文件），与纯 HTML 生成分离。
import type { Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { LayoutSlot, DesignToken } from '../types';
import { FONT_URL_GLOB, faceFileFromUrl } from '../design/subsets';
import { ensureBrowser, loadPlaywright, BrowserUnavailableError, findSystemBrowser } from '../bootstrap';
import { buildHTML, buildPDFHTML } from './html';

// 防溢出重试：测量真实内容高度，超限则按比例降级重排
async function renderPageWithRetry(page: Page, slots: LayoutSlot[], token: DesignToken, pageNo: number, total: number): Promise<FontStatus> {
  const max = 9;
  let scale = 1;
  let lastDims = { h: 0, avail: 0 };
  let status: FontStatus = { loaded: [], failed: [], declared: 0 };
  for (let attempt = 0; attempt < max; attempt++) {
    await page.setContent(buildHTML(slots, token, pageNo, total, scale), { waitUntil: 'load' });
    // 字形必须在这一步就位，否则测量的行宽和截图的字形来自两套字体
    status = await settleFonts(page);
    const dims = await page.evaluate(() => {
      const c = document.querySelector('.content') as HTMLElement;
      // 不能用 scrollHeight：.content 有 min-height，内容再少 scrollHeight 也等于 clientHeight，
      // 这个判断会永远通过 —— 等于防溢出从来没生效过。用「最后一个块的底边」量真实内容高。
      const slots = Array.from(c.querySelectorAll(':scope > .slot')) as HTMLElement[];
      const top = c.getBoundingClientRect().top;
      const last = slots[slots.length - 1];
      const used = last ? Math.ceil(last.getBoundingClientRect().bottom - top) : 0;
      return { h: used, avail: c.clientHeight };
    });
    lastDims = dims;
    if (dims.h <= dims.avail + 4) return status; // 通过
    if (attempt < max - 1) scale = Math.max(0.62, scale * 0.94);  // 降级：整体缩小字号
  }
  // 到达这里说明内容过密，仍输出（分页阶段应尽量规避）
  console.warn(`  ⚠ 第 ${pageNo} 页在 ${max} 次降级后内容高 ${lastDims.h}px 仍超过可用 ${lastDims.avail}px，正文可能压到页脚；建议拆分内容或换用更大画幅`);
  return status;
}

/** 降级到系统浏览器后记住它：一页一次 launch 的话，每页都会先撞一次同一堵墙 */
let systemFallback: string | undefined;

/**
 * 启动浏览器。缺引擎时由 bootstrap 负责「检测 → 引导 → 下载 → 重试」，
 * 这里只做一件事：拿到一个可用的 browser。
 *
 * 注意：这个函数是**整个程序里唯一会触发自动下载**的地方，且只在真正要出图时被调用。
 * `typoforge studio` 启动不会走到这里 —— 用户只是想看界面时，不该被迫等三分钟（施工图坑 21-b）。
 *
 * 第二层兜底：playwright 自带的 chromium 二进制有「最低系统版本」，在 macOS 10.15
 * 这类老系统上**装了也加载不了**（Chromium 141 要 macOS 14+）。此时不是报错退出，
 * 而是换用用户机器上已装的 Chrome / Edge —— 老系统上它往往是唯一能跑的那个。
 */
export async function launchBrowser() {
  const status = await ensureBrowser();
  if (!status.ok) throw new BrowserUnavailableError(status);

  const pw = await loadPlaywright();
  if (!pw) throw new BrowserUnavailableError({ ok: false, reason: 'no-module', message: 'playwright 不可用' });

  const target = systemFallback || status.executablePath;
  const launch = (exe?: string) => pw.chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });

  try {
    return await launch(target);
  } catch (e) {
    const sys = findSystemBrowser();
    if (!sys || sys.path === target) throw e;
    console.warn(`[typoforge] ⚠ 自带 Chromium 起不来，改用系统 ${sys.name}：${sys.path}`);
    console.warn('[typoforge] ⚠ 老系统兼容通道：渲染结果可能与标准包有像素级差异');
    systemFallback = sys.path;
    return launch(sys.path);
  }
}

/**
 * 注册字体路由：把 https://typoforge.local/fonts/x.woff2 的请求换成磁盘上的子集字节。
 *
 * 为什么不用 file:// 或相对路径：setContent 的页面在 about:blank，两者都被安全策略拦掉（§22.7）。
 * route 走网络栈拦截，不受同源限制 —— 但**必须按 page 注册**（坑 22-f）：
 * 少注册一个 page，那一页就静默掉字体，字形变了却不报错，是最难查的一类 bug。
 */
async function installFontRoutes(page: Page): Promise<void> {
  // 字节读一次留在内存：一页一次 setContent 会把 @font-face 重新请求一遍，
  // 22 页就是 22×8.8MB 的盘上读，没必要
  const cache = new Map<string, Buffer>();
  await page.route(FONT_URL_GLOB, async (route) => {
    const file = faceFileFromUrl(route.request().url());
    if (!file) {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'font not found' });
      return;
    }
    let buf = cache.get(file);
    if (!buf) { buf = fs.readFileSync(file); cache.set(file, buf); }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      body: buf,
    });
  });
}

/**
 * 把声明的每一个字面都**显式加载**一遍，再等 fonts.ready。
 *
 * 为什么必须显式：@font-face 是懒加载的 —— 只有某个字真正用到该字面时才会去拉。
 * 于是「代码块里的中文」这种**二级回落**（mono 缺字 → 回落到 sans）会在排版中途才发起请求，
 * fonts.ready 早已 resolve，截图却可能落在字形到位之前：同一份输入两次出图不一样。
 * 实测就是这里漏的（第 6 页代码块里的中文变豆腐块）。
 */
async function settleFonts(page: Page): Promise<FontStatus> {
  await page.evaluate(async () => {
    const sample = 'AaBb0123 中文测试，。「」';
    const jobs: Promise<unknown>[] = [];
    for (const f of Array.from(document.fonts)) {
      const fam = f.family.replace(/"/g, '');
      jobs.push(document.fonts.load(`${f.weight} 16px "${fam}"`, sample).catch(() => null));
    }
    await Promise.all(jobs);
    await document.fonts.ready;
  });
  return probeFonts(page);
}

/**
 * 字形加载体检：@font-face 写了不等于加载成功（URL 404、格式不认、route 漏注册都长一个样）。
 * 只在真正出图时跑一次，失败必须发声 —— 静默掉字体等于静默破坏跨机一致性。
 */
export interface FontStatus { loaded: string[]; failed: string[]; declared: number }

export async function probeFonts(page: Page): Promise<FontStatus> {
  return page.evaluate(() => {
    const all = Array.from(document.fonts);
    const tag = (f: FontFace) => `${f.family.replace(/"/g, '')}@${f.weight}`;
    return {
      declared: all.length,
      loaded: all.filter((f) => f.status === 'loaded').map(tag),
      failed: all.filter((f) => f.status === 'error').map(tag),
    };
  });
}

/**
 * 一页渲染完之后核对字形，只警告一次（22 页的文档不该刷 22 条同样的警告）。
 * C20：告警状态按「每次渲染调用」隔离（局部传入），不能是模块级变量 ——
 * 否则同一进程里第二次导出即使字体真的失败也一声不吭。
 */
interface FontWarnState { warned: boolean }
function checkFontStatus(status: FontStatus, state: FontWarnState): void {
  if (state.warned) return;
  if (status.declared === 0) return;
  if (status.failed.length) {
    state.warned = true;
    console.warn(
      `  ⚠ 字体加载失败：${status.failed.join(', ')}\n` +
      `    已回退到系统字体 —— 这台机器出的图与别人的不同，跨机哈希会不一致\n` +
      `    排查：pnpm fonts:build 重建子集，或 typoforge doctor 看第五项`
    );
  } else if (!status.loaded.length) {
    state.warned = true;
    console.warn('  ⚠ @font-face 已声明但一个字面都没加载上，正在用系统字体');
  }
}

/**
 * C20：PDF 元数据日期归一化 —— Chromium 会写入当前时间，破坏确定性。
 * 旧实现全局替换 /D:\d{14}/，会把正文/内容流里任何碰巧同形的字节也改掉；
 * 现在只认 /CreationDate 与 /ModDate 字段，且替换串等长，不改变 xref 字节偏移。
 */
export function normalizePdfDates(latin1: string): string {
  const fixed = 'D:20000101000000';
  return latin1
    .replace(/(\/CreationDate\s*\(D:)\d{14}/g, `$1${fixed.slice(2)}`)
    .replace(/(\/ModDate\s*\(D:)\d{14}/g, `$1${fixed.slice(2)}`);
}

/**
 * PDF 页面尺寸：默认 3:4（1080×1440）沿用 A4，保证老产物逐字节不变；
 * 显式改过画幅时按画幅出页 —— 否则「选了 16:9 却打出一张 A4」等于参数没生效。
 */
export function pdfPageSize(token: DesignToken): { format: 'A4' } | { width: string; height: string } {
  const isDefaultCanvas = token.canvas.width === 1080 && token.canvas.height === 1440;
  return isDefaultCanvas
    ? { format: 'A4' as const }
    : { width: `${token.canvas.width}px`, height: `${token.canvas.height}px` };
}

// PDF 适配：把每一页排版渲染进一个 PDF 文件（矢量文字，可搜索可复制）
export async function renderPDF(
  plan: { pages: LayoutSlot[][] },
  token: DesignToken,
  outFile: string
): Promise<{ file: string }> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: token.canvas.width, height: token.canvas.height } });
    await installFontRoutes(page);
    // C20：单文档多页（统一一份按需 CSS），不再把多份完整文档 join 在一起
    await page.setContent(buildPDFHTML(plan.pages, token), { waitUntil: 'load' });
    checkFontStatus(await settleFonts(page), { warned: false });
    const isDefaultCanvas = token.canvas.width === 1080 && token.canvas.height === 1440;
    await page.pdf({ path: outFile, ...pdfPageSize(token), printBackground: true, preferCSSPageSize: !isDefaultCanvas });
    // 归一化 PDF 元数据日期：只改 CreationDate / ModDate，等长替换不改 xref 偏移
    const buf = fs.readFileSync(outFile);
    const normalized = normalizePdfDates(buf.toString('latin1'));
    fs.writeFileSync(outFile, Buffer.from(normalized, 'latin1'));
    console.log(`  ✓ ${path.basename(outFile)} (PDF)`);
    return { file: outFile };
  } finally {
    await browser.close();
  }
}

export async function renderPages(
  plan: { pages: LayoutSlot[][] },
  token: DesignToken,
  outDir: string,
  prefix = 'card',
  onPage?: (done: number, total: number) => void
): Promise<{ file: string; width: number; height: number }[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();
  const outputs: { file: string; width: number; height: number }[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: token.canvas.width, height: token.canvas.height },
      deviceScaleFactor: 1,
    });
    await installFontRoutes(page);
    const total = plan.pages.length;
    const fontWarn: FontWarnState = { warned: false };
    for (let i = 0; i < total; i++) {
      const status = await renderPageWithRetry(page, plan.pages[i], token, i + 1, total);
      checkFontStatus(status, fontWarn);
      const file = path.join(outDir, `${prefix}-${String(i + 1).padStart(2, '0')}.png`);
      await page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
      outputs.push({ file, width: token.canvas.width, height: token.canvas.height });
      console.log(`  ✓ ${path.basename(file)}`);
      if (onPage) onPage(i + 1, total);
    }
  } finally {
    await browser.close();
  }
  return outputs;
}

