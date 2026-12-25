// 图片资产：编译期把本地图片读成 data URI + 真实像素尺寸
// 铁律：只吃本地文件（远端 URL 是确定性杀手），尺寸从文件头解析而非渲染期测量
import * as fs from 'fs';
import * as path from 'path';

export interface ProbeResult {
  width: number;
  height: number;
  mime: string;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const MAX_IMAGE_DIM = 65536;
const MAX_IMAGE_PIXELS = 200_000_000;

function validDims(w: number, h: number): boolean {
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w <= MAX_IMAGE_DIM && h <= MAX_IMAGE_DIM && w * h <= MAX_IMAGE_PIXELS;
}

function parseSvgLen(v: string): number {
  const m = String(v).trim().match(/^([\d.]+)\s*(px|pt|pc|cm|mm|in)?$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const u = (m[2] || 'px').toLowerCase();
  const mul = u === 'pt' ? 96 / 72 : u === 'pc' ? 16 : u === 'in' ? 96 : u === 'cm' ? 96 / 2.54 : u === 'mm' ? 96 / 25.4 : 1;
  return n * mul;
}

/** 从文件头解析像素尺寸：PNG / JPEG / GIF / WebP / SVG。认不出返回 null（由调用方明确报错） */
export function probeImage(buf: Buffer, ext = ''): ProbeResult | null {
  const e = ext.toLowerCase();

  // PNG：签名 + IHDR（宽高各 4 字节大端，位于 16 / 20）
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return validDims(w, h) ? { width: w, height: h, mime: 'image/png' } : null;
  }
  // GIF：逻辑屏幕宽高，小端
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    const w = buf.readUInt16LE(6);
    const h = buf.readUInt16LE(8);
    return validDims(w, h) ? { width: w, height: h, mime: 'image/gif' } : null;
  }
  // JPEG：扫描 SOFn 段（C0-CF，排除 C4/C8/CC），跳过填充 0xFF 与无长度标记（01, D0-D9）
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 1) {
      if (buf[i] !== 0xff) { i++; continue; }
      while (i + 1 < buf.length && buf[i + 1] === 0xff) i++;
      if (i + 1 >= buf.length) break;
      const marker = buf[i + 1];
      // 无段长标记：TEM(01)、RST0-7(D0-D7)、SOI(D8)、EOI(D9)、字节填充(00)
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        if (marker === 0xd9) break;
        i += 2;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (i + 8 >= buf.length) break;
        const h = buf.readUInt16BE(i + 5);
        const w = buf.readUInt16BE(i + 7);
        return validDims(w, h) ? { width: w, height: h, mime: 'image/jpeg' } : null;
      }
      if (i + 3 >= buf.length) break;
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
    return null;
  }
  // WebP：VP8X / VP8 / VP8L 三种头
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') {
      const w = 1 + buf.readUIntLE(24, 3);
      const h = 1 + buf.readUIntLE(27, 3);
      return validDims(w, h) ? { width: w, height: h, mime: 'image/webp' } : null;
    }
    if (kind === 'VP8 ') {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return validDims(w, h) ? { width: w, height: h, mime: 'image/webp' } : null;
    }
    if (kind === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      return validDims(w, h) ? { width: w, height: h, mime: 'image/webp' } : null;
    }
    return null;
  }
  // SVG：只解析 <svg ...> 根开标签的属性（避免误读子元素 <rect> 或 stroke-width）
  // E6：只扫前 2048 字节会漏掉「长注释/长 title 之后才是 <svg>」的合法文件 —— 放宽到 64KB
  const head = buf.toString('utf-8', 0, Math.min(buf.length, 65536));
  const svgTag = /<svg\b([^>]*)>/i.exec(head);
  if (svgTag) {
    const attrs = svgTag[1];
    const wAttr = /(?:^|\s)width\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const hAttr = /(?:^|\s)height\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const vb = /(?:^|\s)viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(attrs);
    const wa = wAttr ? parseSvgLen(wAttr[1]) : 0;
    const ha = hAttr ? parseSvgLen(hAttr[1]) : 0;
    // 宽高要么都是绝对长度，要么都回退 viewBox（width="100%" 这类百分比无绝对像素意义）
    const w = wa > 0 && ha > 0 ? wa : vb ? Number(vb[1]) : 0;
    const h = wa > 0 && ha > 0 ? ha : vb ? Number(vb[2]) : 0;
    if (w > 0 && h > 0) {
      if (!validDims(w, h)) return null;
      return { width: Math.round(w), height: Math.round(h), mime: 'image/svg+xml' };
    }
    return { width: 0, height: 0, mime: 'image/svg+xml' };
  }
  if (e && MIME[e]) return null;
  return null;
}

export interface InlineResult {
  uri: string;
  width: number;
  height: number;
  mime: string;
  bytes: number;
}

/** 读本地图片 → data URI。文件不存在/格式认不出都抛错（不静默降级） */
export function inlineImage(file: string): InlineResult {
  const ext = path.extname(file);
  const buf = fs.readFileSync(file);
  const probe = probeImage(buf, ext);
  if (!probe) throw new Error(`无法识别的图片格式：${file}（支持 png/jpg/gif/webp/svg）`);
  const mime = probe.mime || MIME[ext.toLowerCase()] || 'application/octet-stream';
  // SVG 里的 <text> 是本引擎管不到的字形：<img> 内的 SVG 是独立文档，
  // 拿不到页面的 @font-face，只能落到系统字体上 —— 换台机器就换字形，屏蔽系统 CJK 就是豆腐块。
  // 这条不修（要修等于自己写 SVG 文本转路径），但必须说出来（不变量三：失败必须可见）
  const svgClean = mime === 'image/svg+xml'
    ? buf.toString('utf-8')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(desc|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    : '';
  if (mime === 'image/svg+xml' && /<text[\s>]/i.test(svgClean)) {
    console.warn(
      `  ⚠ 图片内含文字：${path.basename(file)}\n` +
      `    <img> 里的 SVG 用不到页面内嵌字体，字形来自系统字体 —— 换台机器可能不一致；\n` +
      `    要跨机一致，请把文字转成轮廓（Illustrator/Figma 导出时选 outline），或用 PNG`
    );
  }
  return {
    uri: `data:${mime};base64,${buf.toString('base64')}`,
    width: probe.width,
    height: probe.height,
    mime,
    bytes: buf.length,
  };
}

// ---------- S1/S2 受控本地资源解析 ----------
// 威胁模型：Studio / MCP 收到的路径来自 state / Markdown / 主题 JSON，按不可信处理。
// CLI 不传 roots —— 本机用户自己的文件是正当能力，只补扩展名与体积上下界。

export interface SafeAssetOptions {
  roots?: string[];       // 传入即强制约束在这些根目录内（realpath 前缀，防 ../ 与符号链接逃逸）
  exts?: string[];        // 扩展名白名单（大小写不敏感，带点）
  maxBytes?: number;
  label?: string;         // 报错文案主语，如「字体文件」「图片」
}

/** 取真实路径；不存在时退回词法解析结果（用于判断候选是否落在根内） */
export function realOrResolved(p: string): string {
  try { return fs.realpathSync(p); } catch { /* 静默：文件不存在时退回词法路径，仅用于根目录前缀判定 */ return path.resolve(p); }
}

/** 路径是否落在任一根目录内（两侧都先 realpath，符号链接不能绕出去） */
export function isInsideRoots(file: string, roots: string[]): boolean {
  const real = realOrResolved(file);
  for (const r of roots) {
    const rr = realOrResolved(r);
    if (real === rr || real.startsWith(rr + path.sep)) return true;
  }
  return false;
}

/**
 * 解析并校验一个本地资源文件：扩展名白名单 + 体积上限 + 可选根目录约束。
 * 失败一律抛中文错误（不静默降级）。
 */
export function safeLocalAsset(file: string, opts: SafeAssetOptions = {}): string {
  const { roots, exts, maxBytes, label = '文件' } = opts;
  if (typeof file !== 'string' || !file.trim()) throw new Error(`${label}路径为空`);
  if (file.includes('\0')) throw new Error(`${label}路径非法：${file}`);
  const restricted = !!(roots && roots.length);
  const candidates: string[] = [];
  if (restricted && !path.isAbsolute(file)) {
    for (const r of roots as string[]) {
      const c = path.resolve(r, file);
      if (!candidates.includes(c)) candidates.push(c);
    }
  }
  const direct = path.resolve(file);
  if (!candidates.includes(direct)) candidates.push(direct);

  let hit: string | undefined;
  let sawOutside = false;
  for (const c of candidates) {
    if (restricted && !isInsideRoots(c, roots as string[])) { sawOutside = true; continue; }
    if (fs.existsSync(c) && fs.statSync(c).isFile()) { hit = c; break; }
  }
  if (!hit) {
    if (sawOutside) throw new Error(`${label}路径越界：${file}（只允许工作目录内的文件）`);
    throw new Error(`${label}不存在：${file}`);
  }
  const real = realOrResolved(hit);
  if (restricted && !isInsideRoots(real, roots as string[])) {
    throw new Error(`${label}路径越界：${file}（只允许工作目录内的文件）`);
  }
  const ext = path.extname(real).toLowerCase();
  if (exts && exts.length && !exts.map((e) => e.toLowerCase()).includes(ext)) {
    throw new Error(`${label}类型不支持：${path.basename(real)}（允许 ${exts.join(' / ')}）`);
  }
  if (maxBytes && fs.statSync(real).size > maxBytes) {
    throw new Error(`${label}过大：${path.basename(real)}（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`);
  }
  return real;
}

/** 远端图片是确定性杀手：同一份 Markdown 在不同时刻可能得到不同字节 */
export function assertLocalImage(src: string): void {
  if (/^https?:\/\//i.test(src)) {
    throw new Error(
      `不支持远端图片：${src}\n` +
      `  确定性要求：图片必须落盘后本地引用（curl -O 下载到同目录，再写 ![](文件名)）`
    );
  }
  if (/^data:/i.test(src)) throw new Error(`图片请写文件路径，不要直接内联 data URI：${src.slice(0, 40)}…`);
}
