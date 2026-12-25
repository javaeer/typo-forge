// S3 Studio：零构建本地 Web 编辑器（Node 原生 HTTP，无前端框架无打包）
// v0.7：参数台收口 —— 画幅 / 纸张 / 配色 / 字体 / 版式 全部可视化，且每条配置都能还原成 CLI 命令
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes, createHash } from 'crypto';
import { spawn } from 'child_process';
import { compileAndRender, compileToPlan, loadTheme, resolveImageFile } from './compiler';
import { buildHTML } from './renderer';
import { platformInfo } from './platforms/registry';
import { editableBlocks } from './binding';
import { writeFrontmatter } from './frontmatter-edit';
import { applyForm, validateForm, type BlockForm } from './block-forms';
import { rewriteBlock } from './rewrite';
import { applyOverrides } from './design/override';
import { typeSizes } from './design/type-parts';
import { setPaperRoots } from './design/paper';
import { listHostFonts } from './design/fonts';
import { RATIO_PRESETS, PAPER_PRESETS, COLOR_SLOTS, ARCHETYPE_LABELS, DENSITY_LABELS } from './design/catalog';
import { ARCHETYPE_IDS, DENSITY_IDS } from './design/recipe';
import { SUPPORT, supportSummary } from './support';
import { FONT_URL_BASE, faceFileFromUrl } from './design/subsets';
import { listBrands, validateTheme } from './ecosystem';
import { normalizeState, stateToOptions, stateToCli, summarize, StudioState, MD_SNIPPETS } from './studio-options';
import { TEMPLATES, readTemplate, defaultTemplate } from './templates';
import { htmlToMdSource } from './html2md';
import { insertAfter, appendSnippet, deleteBlock, retypeBlock, swapBlocks, MdBlockSnippet, MD_BLOCK_SNIPPETS } from './blocks-edit';
import { zipDir } from './zip';
import { assetDirs } from './paths';
import { pageHTML, StudioConfig } from './studio/page';
import { SourceConflictError } from './studio-types';
export { SourceConflictError };
import { classifyExportError, ExportErrorInfo, ExportStage } from './export-stage';
import { ExportQueue } from './studio/export-queue';

// 工作根：CLI 下就是当前目录；桌面版（Electron）由主进程在启动前改到
// 「文稿/TypoForge」—— 打包后 process.cwd() 可能是 / 或应用安装目录，写不进去。
let ROOT = process.cwd();
const outRoot = () => path.join(ROOT, 'output');

/**
 * 换工作根（v2.0 桌面版用）。会顺手建好 output/ 与 .studio/uploads/，
 * 缺目录导致的"导出失败"是最冤的一类错误。
 */
export function setStudioRoot(dir: string): string {
  ROOT = path.resolve(dir);
  fs.mkdirSync(outRoot(), { recursive: true });
  fs.mkdirSync(uploadDir(), { recursive: true });
  // 上传接口返回相对路径，纸张背景图得知道该拿哪个目录当基准
  setPaperRoots([ROOT], { enforce: true });
  return ROOT;
}

/**
 * 打开 MD 时记住它在磁盘上的真实位置。
 * 浏览器文件选择器只给 file.name —— 目录在这一关就丢了；桌面版经 preload
 * 把真实路径传进来（realpath），服务端用它当图片解析基准。
 * key 用相对路径，与 state.file（契约要求相对）对得上。
 */
const sourceOrigins = new Map<string, { realPath: string; openedHash: string; writable: boolean }>();
const originKey = (file: string) => file.replace(/\\/g, '/').replace(/^\.\//, '');
const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

/** Markdown 来源：文件名 + 所在目录。目录用来解析相对图片路径，缺了它图片就只在 cwd 下找 */
function sourceOf(file?: string): { source: string; baseDir?: string; realPath?: string; openedHash?: string; writable?: boolean } {
  if (!file) return { source: 'studio.md' };
  const rec = sourceOrigins.get(originKey(file));
  if (rec && fs.existsSync(rec.realPath)) {
    return {
      source: path.basename(rec.realPath), baseDir: path.dirname(rec.realPath),
      realPath: rec.realPath, openedHash: rec.openedHash, writable: rec.writable,
    };
  }
  // E4：没有关联源文件记录时，相对路径按工作根解析（桌面版 ROOT != cwd 时
  // 直接用 path.dirname(file) 会把 baseDir 指到进程 cwd，相对图片全找不到）
  const abs = path.resolve(ROOT, file);
  return { source: path.basename(abs), baseDir: path.dirname(abs) };
}
// 必须是函数，不能是模块加载时算好的常量：桌面版启动时 setStudioRoot() 会把
// 工作根切到「文稿/TypoForge」，那时写死的旧路径已经失效 —— 上传的图会落到
// 安装目录（常常只读），而 Markdown 在工作根里永远找不到它。
const uploadDir = () => path.join(ROOT, '.studio', 'uploads');

export interface SourceSaveResult { hash: string; backup?: string; bytes: number }

/**
 * 规范化真实路径：macOS 的 /var 是 /private/var 的符号链接，os.tmpdir() 给出的
 * 词法路径与 realpath 不一致；白名单比对必须两边都走 realpath，否则同一文件被判成两个。
 */
function canonPath(p: string): string {
  try { return fs.realpathSync(p); } catch { /* 静默：文件不存在时退回词法路径，仅用于比较 */ return path.resolve(p); }
}

/** 路径是否在「用户显式打开过的真实源文件」白名单内（Electron IPC 与 HTTP 共用此判据） */
export function isAuthorizedSource(realPath: string): boolean {
  try {
    const abs = canonPath(realPath);
    for (const rec of sourceOrigins.values()) {
      if (canonPath(rec.realPath) === abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) return true;
    }
  } catch { /* 静默：非法路径一律视为未授权 */ }
  return false;
}

/** S3：图片解析允许的根目录 —— 工作根 + 已关联源文件所在目录（无 frontmatter/无关联时只有工作根） */
function rootsFor(sc: { baseDir?: string }): string[] {
  const roots = [ROOT];
  if (sc.baseDir) {
    const abs = path.resolve(sc.baseDir);
    if (!roots.includes(abs)) roots.push(abs);
  }
  return roots;
}

/**
 * 显式写回源文件（B4）：冲突检测 → 备份 → 原子写 → 返回新哈希。
 * 绝不做静默覆盖：磁盘哈希与 baseHash 不一致时抛 SourceConflictError。
 * force=true 仅在用户二次确认后由前端传入（跳过冲突检测，但仍备份）。
 */
export function saveSourceFile(
  realPath: string, content: string, baseHash: string, opts?: { force?: boolean }
): SourceSaveResult {
  const abs = path.resolve(realPath);
  if (!isAuthorizedSource(abs)) throw new Error('未授权的源文件路径');
  // S10：baseHash 必填 —— 空基线写回等于绕过冲突检测，宁拒勿覆盖
  if (typeof baseHash !== 'string' || !baseHash.trim()) throw new Error('缺少 baseHash，拒绝无基线写回');
  const current = fs.readFileSync(abs);
  const currentHash = sha256(current);
  if (!opts?.force && currentHash !== baseHash) throw new SourceConflictError(currentHash);
  // 备份：源文件同目录 .typoforge-backups/<timestamp>.md
  const backupRoot = path.join(path.dirname(abs), '.typoforge-backups');
  fs.mkdirSync(backupRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupRoot, `${path.basename(abs)}.${stamp}.md`);
  fs.writeFileSync(backup, current);
  // 保留最近 20 份该源文件的备份，防止磁盘无限膨胀
  try {
    const prefix = `${path.basename(abs)}.`;
    const olds = fs.readdirSync(backupRoot)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.md'))
      .sort();
    while (olds.length > 20) {
      const drop = olds.shift()!;
      try { fs.unlinkSync(path.join(backupRoot, drop)); } catch { /* 静默：单份旧备份清理失败不阻塞保存 */ }
    }
  } catch { /* 静默：备份清理失败不阻塞保存 */ }
  // 原子写：临时文件 + rename（同目录，避免跨文件系统）
  const tmp = `${abs}.tf-tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, content, 'utf-8');
    fs.renameSync(tmp, abs);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 静默：清理临时文件失败不影响主错误 */ }
    throw e;
  }
  const newHash = sha256(content);
  const absCanon = canonPath(abs);
  for (const rec of sourceOrigins.values()) {
    if (canonPath(rec.realPath) === absCanon) rec.openedHash = newHash;
  }
  return { hash: newHash, backup: path.relative(path.dirname(abs), backup), bytes: Buffer.byteLength(content, 'utf-8') };
}

function json(res: http.ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

// S2 请求体上限：默认 8MB，各路由可按语义收紧（见路由里的 limit 参数）。
// 超限必须 reject 且回 413 —— 不能让恶意/误传的大 body 无限吃内存。
const BODY_LIMIT = 8 * 1024 * 1024;
export class BodyTooLargeError extends Error {}
export class BadJsonError extends Error {}
async function readJsonBody(req: http.IncomingMessage, limit = BODY_LIMIT): Promise<any> {
  const raw = await readBody(req, limit);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadJsonError('请求体必须是 JSON 对象');
    }
    return parsed;
  } catch (e) {
    if (e instanceof BadJsonError) throw e;
    throw new BadJsonError('请求体不是合法的 JSON');
  }
}
function readBody(req: http.IncomingMessage, limit = BODY_LIMIT): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new BodyTooLargeError(`请求体超过上限（${Math.round(limit / 1024 / 1024 * 10) / 10}MB）`)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

// S3 会话令牌：启动时生成一次，注入到页面，前端所有 /api/ 请求带上 X-TF-Token。
// 威胁模型：恶意网页用 fetch 打本地服务的 CSRF/DNS-rebinding。
// 本地 CLI/测试用 Node fetch 直连、无 Origin 头 —— 这些是可信本地进程，不强制令牌。
const SESSION_TOKEN = randomBytes(24).toString('hex');
// S11：统一用 URL 解析 Host/Origin 的 hostname（IPv6 带方括号自动规范化），
// 既修 `[::1]:4321` 被误拒，也避免手工 split(':') 把 IPv6 地址切碎。
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function hostNameOf(host: string): string {
  try { return new URL(`http://${host}`).hostname.toLowerCase(); } catch { return ''; /* 静默：畸形 Host 视为非法，入口统一 403 */ }
}
function isOriginAllowed(origin: string, host: string): boolean {
  if (!origin || origin === 'null') return true; // 非浏览器请求没有 Origin
  try {
    const u = new URL(origin);
    const h = hostNameOf(host);
    return (u.protocol === 'http:' || u.protocol === 'https:')
      && (LOCAL_HOSTS.has(u.hostname.toLowerCase()) || (!!h && u.hostname.toLowerCase() === h));
  } catch { return false; /* 静默：畸形 Origin 按不合法处理，下面统一 403 */ }
}

function readRaw(req: http.IncomingMessage, limit = 12 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      // E3：超限走 BodyTooLargeError → 统一 413，不再落到 500
      if (size > limit) { reject(new BodyTooLargeError('文件过大（上限 12MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---------- 配置：所有下拉的选项都从引擎真相源生成，前端不写死任何一项 ----------

let fontCache: { family: string; cjk: boolean }[] | null = null;
function hostFamilies(): { family: string; cjk: boolean }[] {
  if (!fontCache) {
    const seen = new Map<string, boolean>();
    for (const f of listHostFonts()) {
      if (!seen.has(f.family)) seen.set(f.family, f.cjk);
      else if (f.cjk) seen.set(f.family, true);
    }
    fontCache = [...seen.entries()]
      .map(([family, cjk]) => ({ family, cjk }))
      .sort((a, b) => Number(b.cjk) - Number(a.cjk) || a.family.localeCompare(b.family));
  }
  return fontCache;
}

function themeFiles(): { key: string; file: string }[] {
  // 全局安装后内置主题在包根下，不在 cwd —— 必须走 assetDirs（见 paths.ts）
  const dirs = assetDirs('themes');
  if (!dirs.length) return [];
  const seen = new Set<string>();
  const out: { key: string; file: string }[] = [];
  for (const dir of dirs) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const key = path.basename(f, '.json');
      if (seen.has(key)) continue; // 用户目录同名主题覆盖内置
      seen.add(key);
      out.push({ key, file: path.join(dir, f) });
    }
  }
  return out;
}

function themeList(): { id: string; name: string; group: string }[] {
  return themeFiles().map(({ key, file }) => {
    try {
      // E1：按 assetDirs 定位到的真实文件读名称（全局安装/桌面版 ROOT != 安装目录时
      // 旧代码拼 ROOT/themes/<key>.json 会读不到，名称全退化成 key）
      const t = JSON.parse(fs.readFileSync(file, 'utf-8'));
      return { id: key, name: t.name || t.id || key, group: 'template' };
    } catch {
      // 静默：主题 JSON 读不出来就用文件名当显示名，下拉里少一个漂亮名字，但不该因此整个列表失败
      return { id: key, name: key, group: 'template' };
    }
  });
}


function readConfig(): StudioConfig {
  return {
    themes: themeList(),
    platforms: platformInfo().map((p) => ({ id: p.id, label: p.label, kind: p.kind })),
    brands: listBrands().map((b) => ({ id: b.id, name: b.name })),
    ratios: RATIO_PRESETS,
    papers: PAPER_PRESETS,
    archetypes: ARCHETYPE_IDS.map((id) => ({ id, label: ARCHETYPE_LABELS[id] })),
    densities: DENSITY_IDS.map((id) => ({ id, label: DENSITY_LABELS[id] })),
    colors: COLOR_SLOTS,
    fonts: hostFamilies(),
  };
}

// ---------- token 组装：与 CLI 共用 applyOverrides，语义零分叉 ----------

function buildToken(s: StudioState): { token: ReturnType<typeof loadTheme>; notes: string[]; baseColors: Record<string, string> } {
  const base = loadTheme(s.theme, s.brand || undefined);
  // S1：字体文件限定在工作根内（CLI 不传 assetRoots，保留任意本机字体能力）
  const { token, notes } = applyOverrides(base, { ...stateToOptions(s), assetRoots: [ROOT] });
  const dropped = (s as any).__tfNotes;
  if (Array.isArray(dropped) && dropped.length) notes.push(...dropped);
  const baseColors: Record<string, string> = {};
  for (const { key } of COLOR_SLOTS) baseColors[key] = base.color[key];
  return { token, notes, baseColors };
}

/**
 * 上传文件名保真：只替换真正不能出现在文件名里的字符（斜杠/控制字符/NUL/
 * Windows 非法字符），保留空格与全部合法 Unicode（中文、全角标点、繁体、emoji）。
 * 前导点、Windows 设备保留名、空名全部挡住；同名冲突按调用方传入的 taken 加 -2 后缀。
 */
function safeBase(name: string, taken?: Set<string>): string {
  let b = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
  b = b.replace(/[\x00-\x1f\x7f/\\<>:"|?*]/g, '_');
  b = b.replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(b.replace(/\..*$/, ''))) b = '_' + b;
  if (!b) b = 'upload.bin';
  if (taken) {
    const ext = path.extname(b);
    const stem = ext ? b.slice(0, -ext.length) : b;
    let n = 1, cand = b;
    while (taken.has(cand.toLowerCase())) { n++; cand = `${stem}-${n}${ext}`; }
    taken.add(cand.toLowerCase());
    b = cand;
  }
  return b;
}

// ---------- B5：导出任务状态（内存 Map，轮询消费） ----------
interface ExportJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  stages: ExportStage[];
  startedAt: number;
  finishedAt?: number;
  result?: Record<string, unknown>;
  error?: ExportErrorInfo;
  diagnostic?: string;
}
const exportJobs = new Map<string, ExportJob>();
const EXPORT_JOB_MAX = 20;
// E2：导出并发上限 2，其余 FIFO 排队（状态 queued）；每个任务独立 outDir，绝不互相覆盖
const exportQueue = new ExportQueue(2);
function pushExportStage(id: string, stage: string, detail: string) {
  const job = exportJobs.get(id);
  if (!job) return;
  let pct = stage === '完成' ? 100
    : stage === '检查环境' ? 5 : stage === '编译' ? 15 : stage === '分页' ? 25
    : stage === '生成产物' ? 85 : stage === '打包' ? 95 : 50;
  const m = detail.match(/^(\d+)\s*\/\s*(\d+)/);
  if (stage === '渲染' && m && Number(m[2]) > 0) pct = 30 + Math.round((Number(m[1]) / Number(m[2])) * 50);
  const last = job.stages[job.stages.length - 1];
  if (last && last.stage === stage && last.detail === detail) return;
  job.stages.push({ stage, detail, pct });
  if (job.stages.length > 120) job.stages.shift();
}

// ---------- 服务 ----------

export interface StudioServer {
  server: http.Server;
  listen(port: number, host?: string): Promise<number>;
}

export function createStudioServer(): StudioServer {
  // 每次起服务都把纸张图片根目录锁到当前工作根（防任意文件读取；setStudioRoot 会同步更新）
  setPaperRoots([ROOT], { enforce: true });
  let allowRemoteHost = false;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const p = url.pathname;

      // S3 入口守卫：Host 必须是环回；Origin 若存在必须同源；浏览器 API 请求必须带令牌。
      // 显式绑定 0.0.0.0 / ::（如云端预览容器）时放行代理 Host，但仍保留 Origin 同源与令牌校验。
      // Node 直连（CLI/测试/verify）没有 Origin 头，视为可信本地进程，不强制令牌。
      const host = String(req.headers.host || '');
      const hostName = hostNameOf(host);
      if (!allowRemoteHost && !LOCAL_HOSTS.has(hostName)) {
        return json(res, 403, { error: '仅允许本机访问' });
      }
      const origin = String(req.headers.origin || '');
      if (!isOriginAllowed(origin, host)) {
        return json(res, 403, { error: '跨站请求被拒绝' });
      }
      // 浏览器请求必须带会话令牌；显式监听非环回地址时，非 GET 的 API（写文件/导出/上传）
      // 即使没有 Origin 头也必须带令牌，避免同网段任意进程直连改文件。
      const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
      if (p.startsWith('/api/') && (origin || (allowRemoteHost && !isReadMethod)) && req.headers['x-tf-token'] !== SESSION_TOKEN) {
        return json(res, 403, { error: '会话令牌无效' });
      }

      if (p === '/' || p === '/index.html') {
        // S7：页面响应补 CSP —— 内联脚本只认本次随机 nonce；导出产物里的
        // HTML/SVG 已被 /api/file 强制下载，页面自身再禁掉 object/base/form 兜底。
        const nonce = randomBytes(16).toString('base64');
        const csp = [
          "default-src 'self'",
          `script-src 'nonce-${nonce}'`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "connect-src 'self'",
          "frame-src 'self' data: blob:",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': csp,
        });
        res.end(pageHTML(readConfig(), SESSION_TOKEN, nonce));
        return;
      }

      // 预览用字体字节：只暴露清单里的文件名（白名单，防穿越）
      if (p.startsWith('/fonts/')) {
        const file = faceFileFromUrl(`http://x${p}`);
        if (!file) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('font not found'); return; }
        res.writeHead(200, {
          'Content-Type': 'font/woff2',
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(fs.readFileSync(file));
        return;
      }

      if (p === '/api/config') return json(res, 200, readConfig());
      if (p === '/api/themes') return json(res, 200, themeList());

      // 首屏模板（§25.3）：清单与正文分两个路由 —— 清单很轻，正文按需取
      if (p === '/api/templates') return json(res, 200, TEMPLATES);
      if (p === '/api/template') {
        const id = url.searchParams.get('id') || defaultTemplate();
        const { tpl, text } = readTemplate(id);
        return json(res, 200, { id: tpl.id, name: tpl.name, theme: tpl.theme, text });
      }

      if (p === '/api/demo') {
        // F2 热路径异步读取：不阻塞事件循环（字节内容不变）
        const demo = path.join(ROOT, 'examples', 'demo.md');
        let text = '# 标题\n\n正文';
        try { text = await fs.promises.readFile(demo, 'utf-8'); } catch { /* 静默：示例缺失时用占位正文，保持原有降级 */ }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end(text);
        return;
      }

      if (p === '/api/preview' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const { token, notes, baseColors } = buildToken(st);
        const sc = sourceOf(st.file);
        const { ir, plan, token: docToken, bindings } = compileToPlan(body.markdown || '', token, sc.source, { baseDir: sc.baseDir, roots: rootsFor(sc), overrides: stateToOptions(st) });
        const total = plan.pages.length;
        // 预览是**浏览器**渲染的，拿不到 playwright 的 route —— 假域名在这里必然 404，
        // 结果就是"预览用系统字体、导出用内置字集"，所见非所得。
        // 所以把字体 URL 指到本服务自己的 /fonts/ 上（下面有对应路由）。
        // 端口从请求的 Host 头拿：listen(0) 时真实端口只有这里知道
        const rawProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const proto = rawProto === 'https' || rawProto === 'http'
          ? rawProto
          : (origin.startsWith('https://') ? 'https' : 'http');
        const fontBase = `${proto}://${req.headers.host || '127.0.0.1'}/fonts/`;
        const pages = plan.pages.map((slots, i) =>
          buildHTML(slots, docToken, i + 1, total, 1).split(FONT_URL_BASE).join(fontBase));
        return json(res, 200, {
          blocks: ir.blocks.length,
          pages: total,
          html: pages.map((h) => Buffer.from(h, 'utf-8').toString('base64')),
          pageBlockIds: plan.pages.map((p) => Array.from(new Set(p.map((s) => s.block.id)))),
          warnings: plan.warnings || [],
          outline: editableBlocks(ir.blocks),
          meta: {
            blocks: ir.blocks.length,
            pages: total,
            platform: st.platform,
            canvas: { width: token.canvas.width, height: token.canvas.height },
            paper: token.paper ? token.paper.kind : 'solid',
            font: token.type.family,
            recipe: `${token.recipe?.archetype || 'editorial'}/${token.recipe?.density || 'normal'}`,
            notes,
          },
          baseColors,
          themeColors: token.color,
          fontSizes: typeSizes(docToken),
          frontmatter: ir.meta.frontmatter,
          bindings,
          chrome: docToken.chrome,
          diagnostics: ir.diagnostics,
          summary: summarize(st),
          cli: stateToCli(st),
        });
      }

      // v2.7 文档属性：frontmatter 表单写回（值未变时零字节变化）
      if (p === '/api/frontmatter' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const r = writeFrontmatter(String(body.markdown || ''), body.values || {});
        return json(res, 200, { markdown: r.markdown, changed: r.changed });
      }

      if (p === '/api/patch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const { token } = buildToken(st);
        const sc = sourceOf(st.file);
        const { ir } = compileToPlan(body.markdown || '', token, sc.source, { baseDir: sc.baseDir, roots: rootsFor(sc) });
        const find = (bs: any[]): any => {
          for (const b of bs) {
            if (b.id === body.id) return b;
            if (b.children?.length) { const r = find(b.children); if (r) return r; }
          }
          return null;
        };
        const block = find(ir.blocks);
        if (!block) return json(res, 404, { error: `块不存在：${body.id}` });
        // 走 token 级保真（§26.3）：改一个字不该把 **加粗** 洗掉。
        // 跨标记的改动会返回 rewritten:true，前端必须把 warning 显示出来。
        const r = rewriteBlock(body.markdown || '', block, String(body.text ?? ''));
        return json(res, 200, { markdown: r.markdown, rewritten: r.rewritten, warning: r.warning || '' });
      }

      // 块编辑（§26）：前端只发"改哪一块、改成什么"，改写本身是纯函数，在服务端跑
      if (p === '/api/block' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const { token } = buildToken(st);
        const sc = sourceOf(st.file);
        const markdown = String(body.markdown ?? '');
        const { ir } = compileToPlan(markdown, token, sc.source, { baseDir: sc.baseDir, roots: rootsFor(sc) });
        const find = (id: string): any => {
          const walk = (bs: any[]): any => {
            for (const b of bs) {
              if (b.id === id) return b;
              if (b.children?.length) { const r = walk(b.children); if (r) return r; }
            }
            return null;
          };
          return walk(ir.blocks);
        };
        const need = (id: string) => {
          const b = find(id);
          if (!b) throw new Error(`块不存在：${id}（源码可能已经改过，刷新一下再试）`);
          return b;
        };
        const op = String(body.op || '');
        if (op === 'insert') {
          const sn = MD_BLOCK_SNIPPETS.find((x: MdBlockSnippet) => x.id === String(body.snippet));
          if (!sn) throw new Error(`没有这种块：${body.snippet}`);
          const r = insertAfter(markdown, need(body.id), sn);
          return json(res, 200, { markdown: r.markdown, note: `已插入「${sn.label}」` });
        }
        if (op === 'delete') {
          return json(res, 200, { markdown: deleteBlock(markdown, need(body.id)), note: '已删除该块' });
        }
        if (op === 'retype') {
          const to = String(body.to || '');
          if (!['paragraph', 'h2', 'h3', 'ul', 'ol', 'quote'].includes(to)) throw new Error(`不支持改成：${to}`);
          return json(res, 200, { markdown: retypeBlock(markdown, need(body.id), to as any), note: `已改成${to}` });
        }
        if (op === 'swap') {
          return json(res, 200, { markdown: swapBlocks(markdown, need(body.idA), need(body.idB)), note: '已调序' });
        }
        // v2.7 块级表单：前端只发结构化字段，生成源码是服务端纯函数（可单测）
        if (op === 'form') {
          const b = need(body.id);
          const f = validateForm(body.form, String((body.form && body.form.kind) || ''));
          const r = applyForm(markdown, b, f as BlockForm);
          return json(res, 200, { markdown: r.markdown, note: `已写回「${f.kind}」表单` });
        }
        throw new Error(`未知块操作：${op}`);
      }

      if (p === '/api/export' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const id = randomBytes(8).toString('hex');
        const job: ExportJob = { id, status: 'queued', stages: [], startedAt: Date.now() };
        exportJobs.set(id, job);
        if (exportJobs.size > EXPORT_JOB_MAX) {
          const oldest = [...exportJobs.keys()].find((k) => {
            const stt = exportJobs.get(k)?.status;
            return stt !== 'running' && stt !== 'queued';
          });
          if (oldest) exportJobs.delete(oldest);
        }
        // 异步执行，立即返回 id；前端轮询 /api/export/status 获取阶段与可复制诊断
        // E2：进 FIFO 队列，最多 2 个并发；等不到槽位时状态保持 queued
        void exportQueue.run(async () => {
          job.status = 'running';
          try {
            const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
            // 秒级时间戳会重名（同秒两次导出互相覆盖）—— 追加任务 id 前 6 位保证唯一
            const dirName = `studio-${stamp}-${id.slice(0, 6)}`;
            const outDir = path.join(outRoot(), dirName);
            const sc = sourceOf(st.file);
            pushExportStage(id, '检查环境', `主题 ${st.theme} · 平台 ${st.platform}`);
            const manifest = await compileAndRender(body.markdown || '', {
              theme: st.theme,
              platform: st.platform,
              brand: st.brand || undefined,
              outDir,
              source: sc.source,
              baseDir: sc.baseDir,
              roots: rootsFor(sc),
              ...stateToOptions(st),
              onStage: (stage, detail) => pushExportStage(id, stage, detail),
            });
            pushExportStage(id, '打包', '生成产物清单与压缩包');
            const outputs = manifest.outputs.map((o) => ({
              name: path.basename(o.file),
              url: `/api/file?d=${encodeURIComponent(dirName)}&f=${encodeURIComponent(path.basename(o.file))}`,
            }));
            pushExportStage(id, '完成', `${outputs.length} 个文件`);
            job.result = {
              outDir: path.relative(ROOT, outDir),
              outputs,
              zipUrl: `/api/zip?d=${encodeURIComponent(dirName)}`,
              cli: stateToCli(st),
            };
            job.status = 'done';
          } catch (e: any) {
            const err = classifyExportError(e);
            console.error('[studio:export]', err.code, err.message);
            job.error = err;
            job.diagnostic = [
              'TypoForge 导出诊断',
              `时间：${new Date().toISOString()}`,
              `错误码：${err.code}`,
              `标题：${err.title}`,
              `原因：${err.message}`,
              `建议：${err.suggestion}`,
              `阶段：${job.stages.map((s) => s.stage + ' ' + s.detail).join(' → ')}`,
              `技术详情：${err.technical || ''}`,
            ].join('\n');
            job.status = 'error';
          } finally {
            job.finishedAt = Date.now();
          }
        });
        return json(res, 200, { id });
      }

      if (p === '/api/export/status' && req.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        const job = exportJobs.get(id);
        if (!job) return json(res, 404, { error: '导出任务不存在' });
        return json(res, 200, {
          id: job.id,
          status: job.status,
          stages: job.stages,
          waitedSec: Math.round(((job.finishedAt || Date.now()) - job.startedAt) / 1000),
          result: job.result,
          error: job.error,
          diagnostic: job.diagnostic,
        });
      }

      // v3.0 图片块只读预览：表单缩略图 / 插入占位图都用它。
      // 与编译期同一套解析与越界规则（resolveImageFile），不另开一条解析逻辑。
      if (p === '/api/asset' && req.method === 'GET') {
        const rel = url.searchParams.get('path') || '';
        const f = url.searchParams.get('f') || '';
        const sc = sourceOf(f || undefined);
        let hit: string;
        try {
          hit = resolveImageFile(rel, { baseDir: sc.baseDir, extraBases: rootsFor(sc) });
        } catch (e) {
          // 静默：不向上抛成 500，越界/找不到分别转 403/404，原因原文回给前端
          const msg = (e as Error).message || '图片不存在';
          return json(res, /越界/.test(msg) ? 403 : 404, { error: msg });
        }
        const IMG_MIME: Record<string, string> = {
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
          '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
        };
        const ext = path.extname(hit).toLowerCase();
        if (!IMG_MIME[ext]) return json(res, 415, { error: `不支持的图片类型：${ext || '无扩展名'}` });
        if (fs.statSync(hit).size > 20 * 1024 * 1024) return json(res, 413, { error: '图片过大（上限 20MB）' });
        const buf = fs.readFileSync(hit);
        res.writeHead(200, {
          'Content-Type': IMG_MIME[ext],
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          // SVG 可能是可执行文档：即便被直接打开也禁脚本/外链
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        });
        res.end(buf);
        return;
      }

      if (p === '/api/file') {
        const d = url.searchParams.get('d') || '';
        const f = url.searchParams.get('f') || '';
        if (!/^[\w.\-]+$/.test(d) || !f) return json(res, 400, { error: '参数非法' });
        const dir = path.join(outRoot(), d);
        const file = path.resolve(dir, f);
        if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return json(res, 404, { error: '文件不存在' });
        const realDir = fs.realpathSync(dir);
        const realFile = fs.realpathSync(file);
        if (!realFile.startsWith(realDir + path.sep) || !fs.statSync(realFile).isFile()) {
          return json(res, 403, { error: '路径越界' });
        }
        const ext = path.extname(file).toLowerCase();
        const mime =
          ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
          : ext === '.pdf' ? 'application/pdf' : ext === '.html' ? 'text/html; charset=utf-8'
          : ext === '.json' ? 'application/json; charset=utf-8' : ext === '.svg' ? 'image/svg+xml'
          : 'text/plain; charset=utf-8';
        const headers: Record<string, string> = {
          'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        };
        // S7：导出产物里的 HTML/SVG 是同源内联可执行文档 —— 一律强制下载，绝不在 Studio 源下渲染
        if (ext === '.html' || ext === '.htm' || ext === '.svg') {
          headers['Content-Disposition'] = `attachment; filename="${path.basename(file).replace(/["\\\r\n]/g, '_')}"`;
        }
        res.writeHead(200, headers);
        res.end(fs.readFileSync(file));
        return;
      }

      if (p === '/api/zip') {
        const d = url.searchParams.get('d') || '';
        if (!/^[\w.\-]+$/.test(d)) return json(res, 400, { error: '参数非法' });
        const dir = path.join(outRoot(), d);
        if (!fs.existsSync(dir)) return json(res, 404, { error: '目录不存在' });
        const buf = zipDir(dir);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${d}.zip"`,
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(buf);
        return;
      }

      if (p === '/api/upload' && req.method === 'POST') {
        const originalName = url.searchParams.get('name') || 'upload.bin';
        let savedName = safeBase(originalName);
        const buf = await readRaw(req);
        if (!buf.length) return json(res, 400, { error: '空文件' });

        // 桌面版选文件时带上真实磁盘路径：服务端不读这个文件的内容（内容仍由前端给），
        // 只记住它的目录，供相对图片解析用。S9：来源即内容 —— 磁盘文件 sha256 必须与
        // 本次上传字节完全一致才登记，无法靠「存在性 + 扩展名」把任意 .md 混进写回白名单。
        let realFile: string | undefined;
        const param = url.searchParams.get('realpath');
        if (param) {
          try {
            const lexical = path.resolve(param);
            const abs = fs.realpathSync(lexical);
            if (/\.(md|markdown|mdx|txt)$/i.test(abs) && fs.statSync(abs).isFile() && fs.statSync(abs).size === buf.length
                && sha256(fs.readFileSync(abs)) === sha256(buf)) {
              // 校验用 realpath（防符号链接绕扩展名），登记/展示保留用户选择的词法路径
              realFile = lexical;
            }
          } catch { /* 静默：路径非法/不存在/内容不一致都按未关联处理，走降级路径 */ }
        }

        const dir = uploadDir();
        fs.mkdirSync(dir, { recursive: true });
        // S4 纵深兜底：safeBase 已剥掉目录成分，这里确保解析后仍在 uploads/ 内。
        let target = path.resolve(dir, savedName);
        if (!target.startsWith(dir + path.sep)) return json(res, 400, { error: '路径非法' });
        // 同名同内容幂等复用；同名不同内容才加 -2 后缀，绝不静默覆盖已上传的图
        if (fs.existsSync(target) && !fs.readFileSync(target).equals(buf)) {
          const taken = new Set(fs.readdirSync(dir).map((x) => x.toLowerCase()));
          savedName = safeBase(originalName, taken);
          target = path.resolve(dir, savedName);
          if (!target.startsWith(dir + path.sep)) return json(res, 400, { error: '路径非法' });
        }
        fs.writeFileSync(target, buf);
        // 必须返回相对工作根的路径：normalizeState / stateToCli 的契约只认这种形式，
        // 绝对路径会被判为不合法并悄悄回退到 examples/demo.md —— 这正是
        // 「上传了文件却每次都渲染成示例」的根因。
        const rel = path.relative(ROOT, target);
        if (realFile) {
          sourceOrigins.set(originKey(rel), { realPath: realFile, openedHash: sha256(buf), writable: true });
          while (sourceOrigins.size > 50) {
            const firstKey = sourceOrigins.keys().next().value;
            if (firstKey === undefined) break;
            sourceOrigins.delete(firstKey);
          }
        }
        return json(res, 200, {
          path: rel,
          originDir: realFile ? path.dirname(realFile) : undefined,
          originalName,
          savedName,
          contentHash: sha256(buf),
        });
      }

      if (p === '/api/source/info' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const rec = st.file ? sourceOrigins.get(originKey(st.file)) : undefined;
        if (!rec || !fs.existsSync(rec.realPath)) return json(res, 200, { linked: false });
        return json(res, 200, {
          linked: true,
          realPath: rec.realPath,
          openedHash: rec.openedHash,
          currentHash: sha256(fs.readFileSync(rec.realPath)),
          writable: rec.writable,
        });
      }

      if (p === '/api/source/save' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const st = normalizeState(body.state);
        const rec = st.file ? sourceOrigins.get(originKey(st.file)) : undefined;
        if (!rec || !fs.existsSync(rec.realPath)) return json(res, 400, { error: '当前为副本模式，未关联真实源文件' });
        const markdown = typeof body.markdown === 'string' ? body.markdown : '';
        // S10：baseHash 必填 —— 空串不再回退成「无基线直接覆盖」
        const baseHash = typeof body.baseHash === 'string' ? body.baseHash.trim() : '';
        if (!baseHash) return json(res, 400, { error: '缺少 baseHash，拒绝无基线写回' });
        const out = saveSourceFile(rec.realPath, markdown, baseHash, { force: !!body.force });
        return json(res, 200, out);
      }

      if (p === '/api/theme/save' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const id = String(body.id || '').trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,40}$/.test(id)) return json(res, 400, { error: 'id 只能是字母数字._-，2-40 字符' });
        const st = normalizeState(body.state);
        const { token } = buildToken(st);
        const out = { ...token, id, name: String(body.name || id) };
        // 字体 base64 体积大且与机器绑定，不写进主题（改用 --font 时自动内嵌）
        delete out.fontFace;
        delete out.extends;
        const errs = validateTheme(out);
        if (errs.length) return json(res, 400, { error: `主题校验失败：${errs.join('; ')}` });
        const themeRoot = path.join(ROOT, 'themes');
        const file = path.resolve(themeRoot, `${id}.json`);
        // S4 纵深兜底：id 正则已挡住穿越，这里再校验一次解析后仍在 themes/ 内。
        if (!file.startsWith(themeRoot + path.sep)) return json(res, 400, { error: '路径非法' });
        fs.mkdirSync(themeRoot, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
        return json(res, 200, { id, path: path.relative(ROOT, file) });
      }

      return json(res, 404, { error: 'Not found' });
    } catch (e: any) {
      if (e instanceof BadJsonError) {
        return json(res, 400, { error: e.message || '请求体不是合法的 JSON' });
      }
      if (e instanceof BodyTooLargeError) {
        return json(res, 413, { error: e.message || '请求体过大' });
      }
      if (e instanceof SourceConflictError) {
        return json(res, 409, { code: 'SOURCE_CONFLICT', error: e.message, currentHash: e.currentHash });
      }
      console.error('[studio]', e.message || e);
      return json(res, 500, { error: e.message || String(e) });
    }
  });
  return {
    server,
    listen(port: number, host = '127.0.0.1') {
      // S1 默认绑定环回：带文件上传/写盘的服务绝不能默认暴露到局域网。
      // 需要局域网/容器代理访问时显式传 '0.0.0.0'，由调用方负责提示风险（见 CLI）。
      // 端口占用时必须 reject，否则 Promise 永远挂着、进程静默不动 —— 用户看到的是「启动没反应」
      allowRemoteHost = host === '0.0.0.0' || host === '::';
      return new Promise<number>((resolve, reject) => {
        const onError = (e: NodeJS.ErrnoException) => {
          server.removeListener('listening', onListening);
          reject(e);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });
    },
  };
}

/** 用系统默认浏览器打开；失败不要紧，调用方已经打印了可点链接 */
function openExternal(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => { /* 无 xdg-open 的极简系统，忽略 */ });
    child.unref();
  } catch {
    /* 静默：链接已打印在终端与界面上，打不开浏览器不算启动失败 */
  }
}

/** 端口顺延：4321 被占就试 4322，最多 10 次（施工图 §21.3） */
const PORT_RETRY = 10;

export async function startStudio(port = 4321, opts: { open?: boolean; host?: string } = {}): Promise<void> {
  const { listen } = createStudioServer();
  const host = opts.host || '127.0.0.1';

  let actual = -1;
  let lastErr: unknown = null;
  for (let i = 0; i < PORT_RETRY; i++) {
    try {
      actual = await listen(port + i, host);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if ((e as NodeJS.ErrnoException)?.code !== 'EADDRINUSE') throw e;
    }
  }
  if (lastErr || actual < 0) {
    console.error(`[studio] ${port}–${port + PORT_RETRY - 1} 端口都被占用，请用 --port 指定其他端口`);
    process.exitCode = 1;
    return;
  }

  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  const url = `http://localhost:${actual}`;
  console.log(`TypoForge Studio 已启动 → ${url}`);
  if (!isLoopback) {
    console.log(`（正在监听 ${host}：局域网/容器内可访问；写操作仍需会话令牌，请勿暴露到不可信网络）`);
  }
  if (actual !== port) console.log(`（${port} 被占用，已自动改用 ${actual}）`);
  console.log('参数台：画幅 / 纸张 / 配色 / 字体 / 版式 · 右上「导出产物」支持单文件与 zip 打包');
  console.log('按 Ctrl+C 停止');

  // 只做检测提示，不在这里下载 —— 下载推迟到第一次真正出图（施工图坑 21-b）
  try {
    const { ensureBrowser } = require('./bootstrap') as typeof import('./bootstrap');
    const st = await ensureBrowser(false);
    if (!st.ok) {
      console.log('');
      console.log('⚠ 尚未检测到渲染引擎。第一次预览会自动下载 Chromium（约 150MB，需几分钟），');
      console.log('  也可以先手动执行：npx playwright install chromium');
    }
  } catch {
    /* 静默：这是启动时的环境探测，失败＝当作没有渲染引擎，界面里另有提示 */
  }

  if (opts.open !== false) openExternal(url);
}

// 供测试使用
export type { StudioState };
