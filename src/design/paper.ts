// 纸张/背景引擎：把「背景」从一句 color.bg 升级为可组合的纸张系统
// 铁律：全部确定性生成（无随机、无网络请求），缺省时不改变任何默认输出字节
import * as fs from 'fs';
import * as path from 'path';
import { Paper, DesignToken, PaperKind } from '../types';
import { hexToRgb } from './color';

// 纹理色转 rgba（hex 无法直接表达透明度，纹理必须能淡而可见）
function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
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
export function setPaperRoots(roots: string[]): void {
  searchRoots = roots.map((r) => path.resolve(r));
}

export function imageToDataUri(file: string): string {
  const candidates = [...searchRoots.map((r) => path.resolve(r, file)), path.resolve(file)];
  const hit = candidates.find((f) => fs.existsSync(f));
  if (!hit) throw new Error(`纸张图片不存在：${file}\n  查找过：${candidates.join(' / ')}`);
  const p = hit;
  const ext = path.extname(p).toLowerCase().replace('.', '');
  const mime =
    ext === 'svg' ? 'image/svg+xml'
    : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'webp' ? 'image/webp'
    : ext === 'gif' ? 'image/gif'
    : 'image/png';
  return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
}

// 噪点纸：确定性点阵（不是浏览器 feTurbulence，跨机渲染一致）
function noisePattern(color: string, size: number, opacity: number): string {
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
  const userColor = paper.color;
  const stroke = userColor || token.color.muted;
  const ink = userColor || rgba(stroke, 0.45);
  const inkSoft = userColor || rgba(stroke, 0.28);
  const op = paper.opacity ?? 1;
  const d = paper.size || 24;
  const angle = paper.angle ?? 0;

  let layers: string[] = [];   // background-image 列表
  let sizes: string[] = [];    // background-size 列表
  let repeat: string[] = [];
  let extra = '';
  let blend = paper.blend || '';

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
      const from = paper.from || token.color.bg;
      const to = paper.to || token.color.surface;
      layers.push(`linear-gradient(${angle}deg, ${from}, ${to})`);
      sizes.push('100% 100%');
      break;
    }
    case 'noise': {
      // SVG fill 用纯色（rgba 在 SVG 属性上兼容性差），透明度走 fill-opacity
      layers.push(noisePattern(stroke, d, userColor ? op * 0.6 : Math.min(1, op * 0.55)));
      sizes.push(`${d}px ${d}px`);
      repeat.push('repeat');
      break;
    }
    case 'image': {
      if (!paper.image) throw new Error('paper.kind=image 但未提供 image 路径');
      const uri = paper.image.startsWith('data:') ? `url("${paper.image}")` : `url("${imageToDataUri(paper.image)}")`;
      const fit = paper.fit || 'cover';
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
  if (paper.opacity !== undefined) extra += `opacity:${paper.opacity};`;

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
    for (const pair of kv.split(',')) {
      const [k, v] = pair.split('=').map((x) => x.trim());
      if (!v) continue;
      switch (k) {
        case 'color': paper.color = v; break;
        case 'opacity': paper.opacity = Number(v); break;
        case 'size': paper.size = Number(v); break;
        case 'angle': paper.angle = Number(v); break;
        case 'from': paper.from = v; break;
        case 'to': paper.to = v; break;
        case 'image': case 'file': paper.image = v; break;
        case 'fit': paper.fit = v as Paper['fit']; break;
        case 'blend': paper.blend = v; break;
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
