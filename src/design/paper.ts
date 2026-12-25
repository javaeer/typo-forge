// 纸张/背景引擎：把「背景」从一句 color.bg 升级为可组合的纸张系统
// 铁律：全部确定性生成（无随机、无网络请求），缺省时不改变任何默认输出字节
import * as fs from 'fs';
import * as path from 'path';
import { Paper, DesignToken, PaperKind } from '../types';
import { hexToRgb } from './color';
import { probeImage, isInsideRoots, realOrResolved } from '../assets';

// S2/S8：纸张参数白名单（防止 CSS 注入与任意文件读取）
export const PAPER_FITS = ['cover', 'contain', 'repeat'] as const;
export const PAPER_BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'soft-light'] as const;
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
const IMAGE_MAX = 8 * 1024 * 1024;
const DATA_IMG_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/;
// A3 / W3.4 共用的严格色值口径：只放行 #RGB / #RRGGBB、rgb()/rgba() 与命名色白名单。
// 不放行 4–8 位任意 hex、任意字母串（旧 CSS_COLOR_RE 会让 `#88855` 这类非法 5 位 hex 过关）。
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const RGB_COLOR_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/;
const NAMED_COLORS: Record<string, string> = {
  black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF',
  gray: '#808080', grey: '#808080', yellow: '#FFFF00', orange: '#FFA500', purple: '#800080',
  pink: '#FFC0CB', brown: '#A52A2A', cyan: '#00FFFF', magenta: '#FF00FF', lime: '#00FF00',
  navy: '#000080', teal: '#008080', maroon: '#800000', olive: '#808000', silver: '#C0C0C0',
  aqua: '#00FFFF', fuchsia: '#FF00FF', transparent: '#000000',
};

/** 严格校验色值；非法一律中文报错，绝不拼进 CSS（防绕过 parsePaper 的主题 JSON 注入） */
export function assertSafeColor(v: unknown, label: string): string {
  const s = String(v ?? '').trim();
  if (HEX_COLOR_RE.test(s)) return s;
  const rgb = s.match(RGB_COLOR_RE);
  if (rgb && [rgb[1], rgb[2], rgb[3]].every((n) => Number(n) <= 255)) return s;
  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, s.toLowerCase())) return s;
  throw new Error(`${label}非法：${v}（仅支持 #RGB / #RRGGBB / rgb() / 常见命名色）`);
}

/** 把严格色值归一成 #RRGGBB，供需要 hex 的纹理/rgba 计算（hex 输入原样返回，字节不变） */
function colorToHex(v: string): string {
  const s = assertSafeColor(v, '纹理');
  if (HEX_COLOR_RE.test(s)) {
    const h = s.slice(1);
    return h.length === 3 ? h.split('').map((c) => c + c).join('').toUpperCase() : s;
  }
  const rgb = s.match(RGB_COLOR_RE);
  if (rgb) return '#' + [rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
  return NAMED_COLORS[s.toLowerCase()];
}

// 纹理色转 rgba（hex 无法直接表达透明度，纹理必须能淡而可见）
function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(colorToHex(hex));
  return `rgba(${r},${g},${b},${a})`;
}

export const PAPER_KINDS: PaperKind[] = ['solid', 'grid', 'dots', 'lines', 'linen', 'gradient', 'noise', 'image'];

// 确定性伪随机（LCG，固定种子）——噪点图案由代码决定，跨机字节一致
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 将 SVG 字符串转 data URI（确定性：只做百分号编码，不做 base64 之外的变化）
function svgToUri(svg: string): string {
  const enc = svg
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/#/g, '%23');
  return `url("data:image/svg+xml,${enc}")`;
}

// 加载本地图片 → data URI（内嵌，保证离线与确定性；同文件同字节）
//
// 桌面版的工作根（文稿/TypoForge）不等于 process.cwd()，而 Studio 上传接口按契约
// 返回的是相对工作根的路径。没有额外搜索根时 path.resolve 会去安装目录找，
// 于是「上传一张背景图」在桌面版上 100% 失败。CLI 不用设，保持原行为。
let searchRoots: string[] = [];
let rootsEnforced = false;
export function setPaperRoots(roots: string[], opts?: { enforce?: boolean }): void {
  searchRoots = roots.map((r) => path.resolve(r));
  // Studio 传 enforce=true：纸张图片只允许来自工作根内（CLI 不传，保留任意本机路径能力）
  rootsEnforced = !!(opts && opts.enforce);
}

export function imageToDataUri(file: string): string {
  if (typeof file !== 'string' || !file || /[\0\r\n]/.test(file)) throw new Error('纸张图片路径非法');
  const candidates = [...searchRoots.map((r) => path.resolve(r, file)), path.resolve(file)]
    .filter((f, i, a) => a.indexOf(f) === i);
  const allowed = rootsEnforced ? candidates.filter((f) => isInsideRoots(f, searchRoots)) : candidates;
  if (!allowed.length) throw new Error(`纸张图片路径越界：${file}（只允许工作目录内的图片）`);
  const hit = allowed.find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!hit) throw new Error(`纸张图片不存在：${file}\n  查找过：${allowed.join(' / ')}`);
  if (rootsEnforced && !isInsideRoots(realOrResolved(hit), searchRoots)) {
    throw new Error(`纸张图片路径越界：${file}（只允许工作目录内的图片）`);
  }
  const ext = path.extname(hit).toLowerCase();
  if (!IMAGE_EXTS.includes(ext)) {
    throw new Error(`纸张图片类型不支持：${path.basename(hit)}（允许 ${IMAGE_EXTS.join(' / ')}）`);
  }
  const buf = fs.readFileSync(hit);
  if (buf.length > IMAGE_MAX) throw new Error(`纸张图片过大：${path.basename(hit)}（上限 8MB）`);
  // 按真实文件头判定 MIME，不再按扩展名猜（未知内容明确报错）
  const probe = probeImage(buf, ext);
  if (!probe) throw new Error(`无法识别的图片格式：${hit}（支持 png/jpg/gif/webp/svg）`);
  return `data:${probe.mime};base64,${buf.toString('base64')}`;
}

// 噪点纸：确定性点阵（不是浏览器 feTurbulence，跨机渲染一致）
function noisePattern(color: string, size: number, opacity: number): string {
  assertSafeColor(color, '噪点');
  const rnd = lcg(20240501);
  const cells = 16;                       // 密度固定：16×16 网格，图案不随 size 变稀
  const step = size / cells;
  const dots: string[] = [];
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const v = rnd();
      if (v > 0.55) {
        const r = (step * (0.10 + v * 0.14)).toFixed(2);   // 半径按格宽比例，视觉密度稳定
        dots.push(`<circle cx="${(x * step + step / 2).toFixed(2)}" cy="${(y * step + step / 2).toFixed(2)}" r="${r}"/>`);
      }
    }
  }
  return svgToUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><g fill="${color}" fill-opacity="${opacity}">${dots.join('')}</g></svg>`
  );
}

/**
 * 生成纸张 CSS：作用于 body::before 覆盖层，内容层提升 z-index
 * 返回空串表示 solid 纯色（走原有 color.bg，零字节变化）
 */
export function paperCSS(paper: Paper | undefined, token: DesignToken): string {
  if (!paper || paper.kind === 'solid') return '';
  // 颜色策略：用户显式给色 → 原样（他自己负责浓淡）；
  // 未给 → 取 muted 并套默认透明度（border 太浅，纹理等于看不见）
  const userColor = paper.color ? assertSafeColor(paper.color, '纸张 color') : undefined;
  const stroke = userColor || assertSafeColor(token.color.muted, '主题 muted');
  const strokeHex = colorToHex(stroke);
  const ink = userColor || rgba(strokeHex, 0.45);
  const inkSoft = userColor || rgba(strokeHex, 0.28);
  const op = Number.isFinite(paper.opacity) ? Math.min(1, Math.max(0, paper.opacity as number)) : 1;
  const d = Number.isFinite(paper.size) && (paper.size as number) > 0 ? Math.min(400, paper.size as number) : 24;
  const angle = Number.isFinite(paper.angle) ? Math.min(360, Math.max(-360, paper.angle as number)) : 0;

  let layers: string[] = [];   // background-image 列表
  let sizes: string[] = [];    // background-size 列表
  let repeat: string[] = [];
  let extra = '';
  let blend = paper.blend || '';
  if (blend && !(PAPER_BLENDS as readonly string[]).includes(blend)) {
    throw new Error(`纸张混合模式不支持：${blend}（可选 ${PAPER_BLENDS.join(' / ')}）`);
  }

  switch (paper.kind) {
    case 'grid': {
      // 细网格：横竖各一组，间距 d
      layers.push(
        `linear-gradient(to right, ${ink} 1px, transparent 1px)`,
        `linear-gradient(to bottom, ${ink} 1px, transparent 1px)`
      );
      sizes.push(`${d}px ${d}px`, `${d}px ${d}px`);
      break;
    }
    case 'dots': {
      // 点阵纸：圆点直径取 d/8
      const r = Math.max(1, Math.round(d / 8));
      layers.push(`radial-gradient(circle at ${r}px ${r}px, ${ink} ${r}px, transparent ${r}px)`);
      sizes.push(`${d}px ${d}px`);
      break;
    }
    case 'lines': {
      // 横线纸（可指定角度做斜纹）
      const dir = angle % 180 === 90 ? 'to right' : angle % 180 === 0 ? 'to bottom' : `${angle}deg`;
      layers.push(`repeating-linear-gradient(${dir}, ${ink} 0, ${ink} 1px, transparent 1px, transparent ${d}px)`);
      sizes.push(`auto`);
      break;
    }
    case 'linen': {
      // 布纹：两组不同间距的细线叠加，模拟织物经纬（软硬两档透明度，避免糊成一片）
      layers.push(
        `repeating-linear-gradient(0deg, ${inkSoft} 0, ${inkSoft} 1px, transparent 1px, transparent ${Math.round(d / 2)}px)`,
        `repeating-linear-gradient(90deg, ${ink} 0, ${ink} 1px, transparent 1px, transparent ${d}px)`
      );
      sizes.push('auto', 'auto');
      break;
    }
    case 'gradient': {
      const from = assertSafeColor(paper.from || token.color.bg, '纸张 from');
      const to = assertSafeColor(paper.to || token.color.surface, '纸张 to');
      layers.push(`linear-gradient(${angle}deg, ${from}, ${to})`);
      sizes.push('100% 100%');
      break;
    }
    case 'noise': {
      // SVG fill 用纯色（rgba 在 SVG 属性上兼容性差），透明度走 fill-opacity
      layers.push(noisePattern(strokeHex, d, userColor ? op * 0.6 : Math.min(1, op * 0.55)));
      sizes.push(`${d}px ${d}px`);
      repeat.push('repeat');
      break;
    }
    case 'image': {
      if (!paper.image) throw new Error('paper.kind=image 但未提供 image 路径');
      let uri: string;
      if (paper.image.startsWith('data:')) {
        // S2/S8：data URI 只接受位图/SVG 的 base64，且体积受控 —— 杜绝任意 MIME 与引号逃逸
        if (!DATA_IMG_RE.test(paper.image)) {
          throw new Error('纸张图片 data URI 非法：仅允许 data:image/(png|jpeg|webp|gif|svg+xml);base64,');
        }
        if (paper.image.length > Math.ceil(IMAGE_MAX * 4 / 3) + 64) throw new Error('纸张图片过大（上限 8MB）');
        uri = `url("${paper.image}")`;
      } else {
        uri = `url("${imageToDataUri(paper.image)}")`;
      }
      const fit = paper.fit || 'cover';
      if (!(PAPER_FITS as readonly string[]).includes(fit)) {
        throw new Error(`纸张图片铺法不支持：${fit}（可选 ${PAPER_FITS.join(' / ')}）`);
      }
      layers.push(uri);
      if (fit === 'cover') { sizes.push('cover'); repeat.push('no-repeat'); }
      else if (fit === 'contain') { sizes.push('contain'); repeat.push('no-repeat'); }
      else { sizes.push(`${d}px auto`); repeat.push('repeat'); }
      break;
    }
  }

  // 叠加顺序：background-image 列表按层顺序绘制，第一层在最上
  const bgImage = layers.join(', ');
  const bgSize = sizes.join(', ');
  const bgRepeat = repeat.length ? repeat.join(', ') : 'repeat';
  if (blend) extra += `mix-blend-mode:${blend};`;
  if (paper.opacity !== undefined) extra += `opacity:${op};`;

  return `
    html,body { min-height:${token.canvas.height}px; }
    body::before { content:""; position:absolute; inset:0; pointer-events:none; z-index:0;
      background-image:${bgImage}; background-size:${bgSize}; background-repeat:${bgRepeat};${extra} }
    .chrome,.footer { z-index:1; }
    .content { position:relative; z-index:1; }`;
}

// 把 CLI / 主题里的简写解析成 Paper（供 --paper 参数与主题 JSON 共用）
export function parsePaper(spec: string | undefined, token?: DesignToken): Paper | undefined {
  if (!spec) return undefined;
  const s = spec.trim();
  if (!s || s === 'solid' || s === 'none') return undefined;
  // 语法：kind[:k=v,k=v...]  例如 grid:size=32,color=#ddd  / image:file=./p.png,fit=cover
  const [kind, ...rest] = s.split(':');
  if (!PAPER_KINDS.includes(kind as PaperKind)) throw new Error(`未知纸张类型：${kind}（可选 ${PAPER_KINDS.join(' / ')}）`);
  const paper: Paper = { kind: kind as PaperKind };
  const kv = rest.join(':');
  if (kv) {
    // E9：按 `,(?=key=)` 分段，value 只在首个 `=` 处切 —— data: URI 里的逗号与 `=` 不能被截断
    const segs: string[] = [];
    let start = 0;
    for (let i = 0; i < kv.length; i++) {
      if (kv[i] === ',' && /^[a-z]+\s*=/.test(kv.slice(i + 1))) {
        segs.push(kv.slice(start, i));
        start = i + 1;
      }
    }
    segs.push(kv.slice(start));
    for (const pair of segs) {
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v) continue;
      switch (k) {
        case 'color': case 'from': case 'to':
          assertSafeColor(v, '纸张颜色');
          if (k === 'color') paper.color = v; else if (k === 'from') paper.from = v; else paper.to = v;
          break;
        case 'opacity': {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`纸张透明度需在 0–1 之间，收到：${v}`);
          paper.opacity = n;
          break;
        }
        case 'size': {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 1 || n > 400) throw new Error(`纸张纹理尺寸需在 1–400 之间，收到：${v}`);
          paper.size = n;
          break;
        }
        case 'angle': {
          const n = Number(v);
          if (!Number.isFinite(n) || n < -360 || n > 360) throw new Error(`纸张角度需在 -360–360 之间，收到：${v}`);
          paper.angle = n;
          break;
        }
        case 'image': case 'file': paper.image = v; break;
        case 'fit':
          if (!(PAPER_FITS as readonly string[]).includes(v)) throw new Error(`纸张图片铺法不支持：${v}（可选 ${PAPER_FITS.join(' / ')}）`);
          paper.fit = v as Paper['fit'];
          break;
        case 'blend':
          if (!(PAPER_BLENDS as readonly string[]).includes(v)) throw new Error(`纸张混合模式不支持：${v}（可选 ${PAPER_BLENDS.join(' / ')}）`);
          paper.blend = v;
          break;
        default: throw new Error(`纸张参数未知：${k}`);
      }
    }
  }
  return paper;
}

export function describePaper(p: Paper | undefined): string {
  if (!p) return 'solid（纯色）';
  const bits: string[] = [p.kind];
  if (p.size) bits.push(`size=${p.size}`);
  if (p.color) bits.push(`color=${p.color}`);
  if (p.angle !== undefined) bits.push(`angle=${p.angle}`);
  if (p.image) bits.push(`image=${path.basename(p.image)}`);
  if (p.fit) bits.push(`fit=${p.fit}`);
  return bits.join(' · ');
}
