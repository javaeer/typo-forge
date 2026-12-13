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

/** 从文件头解析像素尺寸：PNG / JPEG / GIF / WebP / SVG。认不出返回 null（由调用方明确报错） */
export function probeImage(buf: Buffer, ext = ''): ProbeResult | null {
  const e = ext.toLowerCase();

  // PNG：签名 + IHDR（宽高各 4 字节大端，位于 16 / 20）
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), mime: 'image/png' };
  }
  // GIF：逻辑屏幕宽高，小端
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), mime: 'image/gif' };
  }
  // JPEG：扫描 SOFn 段（C0-CF，排除 C4/C8/CC）
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), mime: 'image/jpeg' };
      }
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
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), mime: 'image/webp' };
    }
    if (kind === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, mime: 'image/webp' };
    }
    if (kind === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, mime: 'image/webp' };
    }
    return null;
  }
  // SVG：读 width/height，退化用 viewBox
  const head = buf.toString('utf-8', 0, Math.min(buf.length, 2048));
  if (/<svg[\s>]/i.test(head)) {
    const num = (v: string) => Number(String(v).replace(/[^\d.]/g, '')) || 0;
    const wAttr = /\bwidth\s*=\s*["']([\d.]+)/i.exec(head);
    const hAttr = /\bheight\s*=\s*["']([\d.]+)/i.exec(head);
    const vb = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(head);
    const w = wAttr ? num(wAttr[1]) : vb ? num(vb[1]) : 0;
    const h = hAttr ? num(hAttr[1]) : vb ? num(vb[2]) : 0;
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h), mime: 'image/svg+xml' };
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
  if (mime === 'image/svg+xml' && /<text[\s>]/i.test(buf.toString('utf-8'))) {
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
