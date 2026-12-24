// Studio ⇄ CLI 的同一套参数语义（纯函数，零 IO，可单测）
// 目的：Studio 面板上勾的每一项，都能还原成一条等价 CLI 命令 —— 所见即所得，也能带出去复现
import { ApplyOptions } from './design/override';
import { formatPaper, COLOR_SLOTS, ColorSlotKey } from './design/catalog';
import { PAPER_KINDS, PAPER_FITS, PAPER_BLENDS } from './design/paper';
import { FONT_SIZE_KEYS, FONT_SIZE_MIN, FONT_SIZE_MAX, typeSizes } from './design/type-parts';
import {
  IMAGE_FRAME_KINDS, IMAGE_BORDER_KINDS, IMAGE_TONES,
  FRAME_MIN, FRAME_MAX, type ImageFrameKind, type ImageBorderKind, type ImageTone,
} from './design/image-frame';

export interface StudioPaperOpts {
  color?: string;
  size?: number;
  opacity?: number;
  angle?: number;
  from?: string;
  to?: string;
  image?: string;
  fit?: string;
  blend?: string;
}

export interface StudioState {
  theme: string;
  platform: string;
  brand?: string;
  ratio?: string;          // 比例 id（'' = 跟随主题）
  size?: string;           // 精确画幅 1080x1440（优先于 ratio）
  paper: string;           // solid | grid | ... 
  paperOpts: StudioPaperOpts;
  colors: Partial<Record<ColorSlotKey, string>>;   // 留空 = 跟随主题
  font?: string;
  mono?: string;
  fontFiles?: string[];
  archetype?: string;
  density?: string;
  fontScale?: number;        // 全局字号倍率 0.6..2；undefined/1 = 跟随主题
  fontSizes?: Record<string, number>;  // 各部件字号独立覆盖（px），优先级高于 fontScale
  // v2.6 图片装裱：全局默认帧，单图 {...} 优先；缺省等价于 plain
  imageFrame?: string;
  imageBorder?: string;
  imageTone?: string;
  imageRotate?: number;
  // 文案三态：undefined=跟随主题、''=移除、非空=自定义
  header?: string;
  footer?: string;
  coverKicker?: string;
  pageNumber?: string;
  pageCode?: string;
  badge?: string;
  prev?: string;
  next?: string;
  file?: string;           // 载入的 Markdown 文件（.studio/uploads/xxx.md），用于导出与等价命令
}

export function emptyState(theme = 'editorial', platform = 'xhs'): StudioState {
  return { theme, platform, paper: 'solid', paperOpts: {}, colors: {}, ratio: '', size: '', archetype: '', density: '' };
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : String(v));
const num = (v: unknown): number | undefined => {
  if (v === '' || v === undefined || v === null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const htmlColor = (v: string): string => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : '');

/** 只接受「相对路径 + markdown 扩展名」，杜绝 ../ 穿越与任意路径回显 */
function mdPath(v: string): string | undefined {
  if (!v || v.length > 200) return undefined;
  if (v.includes('..') || /^[/\\]/.test(v) || /^[a-zA-Z]:/.test(v)) return undefined;
  return /\.(md|markdown|mdx|txt)$/i.test(v) ? v : undefined;
}

/** 把前端传来的任意 JSON 归一化成合法状态；非法值一律丢弃（宁缺勿错，不抛错打断预览） */
export function normalizeState(raw: any): StudioState {
  const s = emptyState(str(raw?.theme) || 'editorial', str(raw?.platform) || 'xhs');
  // S8：被丢弃的非法值必须留痕（不静默降级），由 buildToken 汇入 notes 展示给用户
  const notes: string[] = [];
  const numIn = (v: unknown, lo: number, hi: number, label: string): number | undefined => {
    const n = num(v);
    if (n === undefined) return undefined;
    if (n < lo || n > hi) { notes.push(`${label}超出范围（${lo}–${hi}），已忽略：${n}`); return undefined; }
    return n;
  };
  s.brand = str(raw?.brand) || undefined;
  s.ratio = str(raw?.ratio);
  s.size = str(raw?.size);
  const sizeM = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(s.size);
  if (!sizeM) s.size = '';
  else {
    const w = Number(sizeM[1]), h = Number(sizeM[2]);
    if (w < 160 || w > 8000 || h < 160 || h > 8000) {
      notes.push(`画幅尺寸超出范围（160–8000），已忽略：${s.size}`);
      s.size = '';
    }
  }
  if (s.size) s.ratio = '';                       // 精确尺寸优先，避免两个来源打架
  const paperRaw = str(raw?.paper) || 'solid';
  if (!(PAPER_KINDS as string[]).includes(paperRaw)) {
    notes.push(`未知纸张类型，已回退纯色：${paperRaw}`);
    s.paper = 'solid';
  } else s.paper = paperRaw;
  const po = raw?.paperOpts || {};
  const fitRaw = str(po.fit);
  const blendRaw = str(po.blend);
  let imageRaw = str(po.image);
  if (imageRaw && (imageRaw.length > 8 * 1024 * 1024 || /["'\r\n\0]/.test(imageRaw))) {
    notes.push('纸张图片路径含非法字符或过长，已忽略');
    imageRaw = '';
  }
  if (fitRaw && !(PAPER_FITS as readonly string[]).includes(fitRaw)) {
    notes.push(`纸张铺法不支持，已忽略：${fitRaw}`);
  }
  if (blendRaw && !(PAPER_BLENDS as readonly string[]).includes(blendRaw)) {
    notes.push(`纸张混合模式不支持，已忽略：${blendRaw}`);
  }
  s.paperOpts = {
    color: htmlColor(str(po.color)) || undefined,
    size: numIn(po.size, 1, 400, '纸张尺寸'),
    opacity: numIn(po.opacity, 0, 1, '纸张透明度'),
    angle: numIn(po.angle, -360, 360, '纸张角度'),
    from: htmlColor(str(po.from)) || undefined,
    to: htmlColor(str(po.to)) || undefined,
    image: imageRaw || undefined,
    fit: (PAPER_FITS as readonly string[]).includes(fitRaw) ? fitRaw : undefined,
    blend: (PAPER_BLENDS as readonly string[]).includes(blendRaw) ? blendRaw : undefined,
  };
  s.colors = {};
  for (const { key } of COLOR_SLOTS) {
    const v = htmlColor(str(raw?.colors?.[key]));
    if (v) s.colors[key] = v;
  }
  // S8：字体族名进 CSS 声明 —— 引号/分号/花括号/尖括号/反斜杠/换行一律判非法
  const badFamily = (v: string) => /[;"'{}<>\r\n\\]/.test(v);
  const fRaw = str(raw?.font);
  if (fRaw && badFamily(fRaw)) { notes.push(`字体名含非法字符，已忽略：${fRaw.slice(0, 40)}`); s.font = undefined; }
  else s.font = fRaw || undefined;
  const mRaw = str(raw?.mono);
  if (mRaw && badFamily(mRaw)) { notes.push(`等宽字体名含非法字符，已忽略：${mRaw.slice(0, 40)}`); s.mono = undefined; }
  else s.mono = mRaw || undefined;
  s.fontFiles = Array.isArray(raw?.fontFiles)
    ? (raw.fontFiles as unknown[]).map(str).filter((f: string) => f && f.length <= 400 && !f.includes('\0'))
    : undefined;
  s.archetype = str(raw?.archetype) || '';
  s.density = str(raw?.density) || '';
  s.fontScale = numIn(raw?.fontScale, 0.6, 2, '字号倍率');
  // 各部件字号独立覆盖：只认白名单部件 + 8..200px，非法项丢弃并留 notes（不静默）
  if (raw?.fontSizes && typeof raw.fontSizes === 'object' && !Array.isArray(raw.fontSizes)) {
    const sizes: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.fontSizes)) {
      if (!FONT_SIZE_KEYS.includes(k)) { notes.push(`未知字号部件，已忽略：${k}`); continue; }
      const n = num(v);
      if (n === undefined || !Number.isInteger(n) || n < FONT_SIZE_MIN || n > FONT_SIZE_MAX) {
        notes.push(`字号部件 ${k} 超出范围（${FONT_SIZE_MIN}–${FONT_SIZE_MAX}），已忽略：${v}`);
        continue;
      }
      sizes[k] = n;
    }
    if (Object.keys(sizes).length) s.fontSizes = sizes;
  }
  // v2.6 图片装裱：枚举白名单 + 角度范围，非法丢弃并留 notes（不静默）
  const frameRaw = str(raw?.imageFrame);
  if (frameRaw && !(IMAGE_FRAME_KINDS as readonly string[]).includes(frameRaw)) {
    notes.push(`未知装裱帧，已忽略：${frameRaw}`);
  } else s.imageFrame = frameRaw || undefined;
  const bRaw = str(raw?.imageBorder);
  if (bRaw && !(IMAGE_BORDER_KINDS as readonly string[]).includes(bRaw)) {
    notes.push(`未知外边框样式，已忽略：${bRaw}`);
  } else s.imageBorder = bRaw || undefined;
  const tRaw = str(raw?.imageTone);
  if (tRaw && !(IMAGE_TONES as readonly string[]).includes(tRaw)) {
    notes.push(`未知纸底色，已忽略：${tRaw}`);
  } else s.imageTone = tRaw || undefined;
  s.imageRotate = numIn(raw?.imageRotate, FRAME_MIN.rotate, FRAME_MAX.rotate, '图片倾斜角度');
  // 文案三态：键不存在 → undefined（跟随）；存在则 ''=移除，非空=自定义。
  // 用 `in` 判断键是否存在，不能靠 `||`（那会把 '' 吞掉）。
  for (const key of ['header', 'footer', 'coverKicker', 'pageNumber', 'pageCode', 'badge', 'prev', 'next'] as const) {
    if (raw && Object.prototype.hasOwnProperty.call(raw, key)) {
      const v = str(raw[key]);
      if (v.length > 200) continue;                 // 超长视为非法，保留 undefined
      s[key] = v;
    }
  }
  s.file = mdPath(str(raw?.file));
  if (notes.length) Object.defineProperty(s, '__tfNotes', { value: notes, enumerable: false, configurable: true });
  return s;
}

/** 状态 → ApplyOptions（与 CLI 的 --ratio/--paper/--accent… 完全同构） */
export function stateToOptions(s: StudioState): ApplyOptions {
  const paper = formatPaper(s.paper, { ...s.paperOpts, image: s.paperOpts.image } as any);
  return {
    ratio: s.ratio || undefined,
    size: s.size || undefined,
    paper: paper || undefined,
    accent: s.colors.accent,
    bg: s.colors.bg,
    fg: s.colors.fg,
    muted: s.colors.muted,
    surface: s.colors.surface,
    border: s.colors.border,
    font: s.font,
    mono: s.mono,
    fontFiles: s.fontFiles && s.fontFiles.length ? s.fontFiles : undefined,
    archetype: s.archetype || undefined,
    density: s.density || undefined,
    fontScale: s.fontScale,
    fontSizes: s.fontSizes,
    imageFrame: s.imageFrame,
    imageBorder: s.imageBorder,
    imageTone: s.imageTone,
    imageRotate: s.imageRotate,
    header: s.header,
    footer: s.footer,
    coverKicker: s.coverKicker,
    pageNumber: s.pageNumber,
    pageCode: s.pageCode,
    badge: s.badge,
    prev: s.prev,
    next: s.next,
  };
}

function q(v: string): string {
  return /[\s"'$,]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v;
}

/** 状态 → 等价 CLI 命令（Studio 顶部「复制命令」按钮的内容） */
export function stateToCli(s: StudioState, input?: string, outDir = 'output'): string {
  const o = stateToOptions(s);
  const src = input || s.file || 'examples/demo.md';
  const parts = ['typoforge render', q(src), `--theme ${q(s.theme)}`, `--platform ${q(s.platform)}`];
  if (s.brand) parts.push(`--brand ${q(s.brand)}`);
  if (o.size) parts.push(`--size ${q(o.size)}`);
  else if (o.ratio) parts.push(`--ratio ${q(o.ratio)}`);
  if (o.archetype) parts.push(`--archetype ${q(o.archetype)}`);
  if (o.density) parts.push(`--density ${q(o.density)}`);
  if (s.fontScale !== undefined && Math.abs(s.fontScale - 1) > 0.001) parts.push(`--font-scale ${s.fontScale}`);
  if (s.fontSizes) {
    const pairs = Object.entries(s.fontSizes).map(([k, v]) => `${k}=${v}`);
    if (pairs.length) parts.push(`--font-size ${q(pairs.join(','))}`);
  }
  if (s.imageFrame) parts.push(`--image-frame ${q(s.imageFrame)}`);
  if (s.imageBorder) parts.push(`--image-border ${q(s.imageBorder)}`);
  if (s.imageTone) parts.push(`--image-tone ${q(s.imageTone)}`);
  if (s.imageRotate !== undefined) parts.push(`--image-rotate ${s.imageRotate}`);
  // 文案三态：undefined 不写（跟随主题）；'' 写空串参数表示移除；非空写值
  for (const [flag, v] of [['--header', s.header], ['--footer', s.footer], ['--cover-kicker', s.coverKicker], ['--page-number', s.pageNumber], ['--page-code', s.pageCode], ['--badge', s.badge], ['--prev', s.prev], ['--next', s.next]] as const) {
    if (v === undefined) continue;
    parts.push(v === '' ? `${flag} ''` : `${flag} ${q(v)}`);
  }
  if (o.paper) parts.push(`--paper ${q(o.paper)}`);
  for (const { key } of COLOR_SLOTS) {
    const v = (o as any)[key];
    if (v) parts.push(`--${key} ${v}`);
  }
  if (o.font) parts.push(`--font ${q(o.font)}`);
  if (o.mono) parts.push(`--mono ${q(o.mono)}`);
  for (const f of o.fontFiles || []) parts.push(`--font-file ${q(f)}`);
  parts.push(`-o ${outDir}`);
  return parts.join(' ');
}

/** 状态 → 人类可读摘要（预览结束点在状态栏显示，让「改了什么」一眼可见） */
export function summarize(s: StudioState): string[] {
  const bits: string[] = [];
  if (s.size) bits.push(`画幅 ${s.size}`);
  else if (s.ratio) bits.push(`画幅 ${s.ratio}`);
  if (s.paper && s.paper !== 'solid') bits.push(`纸张 ${s.paper}`);
  const colorCount = Object.keys(s.colors).length;
  if (colorCount) bits.push(`配色 ${colorCount} 项`);
  if (s.font) bits.push(`字体 ${s.font}`);
  if (s.archetype) bits.push(`版式 ${s.archetype}`);
  if (s.density) bits.push(`密度 ${s.density}`);
  if (s.fontScale !== undefined && Math.abs(s.fontScale - 1) > 0.001) bits.push(`字号 ${Math.round(s.fontScale * 100)}%`);
  const partCount = s.fontSizes ? Object.keys(s.fontSizes).length : 0;
  if (partCount) bits.push(`部件字号 ${partCount} 项`);
  const frameBits: string[] = [];
  if (s.imageFrame) frameBits.push(`帧 ${s.imageFrame}`);
  if (s.imageBorder) frameBits.push(`边框 ${s.imageBorder}`);
  if (s.imageTone) frameBits.push(`底色 ${s.imageTone}`);
  if (s.imageRotate !== undefined) frameBits.push(`倾斜 ${s.imageRotate}°`);
  if (frameBits.length) bits.push(`图片装裱 ${frameBits.join('·')}`);
  const chromeBits: string[] = [];
  if (s.header !== undefined) chromeBits.push(s.header === '' ? '无页眉' : '页眉');
  if (s.footer !== undefined) chromeBits.push(s.footer === '' ? '无页脚' : '页脚');
  if (s.coverKicker !== undefined) chromeBits.push(s.coverKicker === '' ? '无封面标识' : '封面标识');
  if (s.pageNumber !== undefined) chromeBits.push(s.pageNumber === '' ? '无页码' : '页码');
  if (s.pageCode !== undefined) chromeBits.push(s.pageCode === '' ? '无编号' : '编号');
  if (s.badge !== undefined) chromeBits.push(s.badge === '' ? '无徽标' : '徽标');
  if (s.prev !== undefined) chromeBits.push(s.prev === '' ? '无上一章' : '上一章');
  if (s.next !== undefined) chromeBits.push(s.next === '' ? '无下一章' : '下一章');
  if (chromeBits.length) bits.push(chromeBits.join('·'));
  return bits;
}

/**
 * 指令块模板：`:::stat` 这种语法没人猜得出来，所以面板里放一个「插入」下拉。
 * 模板放在这里（而不是页面脚本的字符串里）有两个原因：
 * ① 可被 tests 直接 parseMarkdown 验证 —— 模板自身必须合法，否则点一下就报错；
 * ② 避开模板字符串里反斜杠二次转义的坑（见施工图 §12.3）。
 */
export interface MdSnippet { id: string; label: string; hint: string; text: string }

export const MD_SNIPPETS: MdSnippet[] = [
  {
    id: 'stat', label: '大数字', hint: '一个数字 + 一句它说明什么',
    text: ':::stat 87%\n一句话说明这个数字\n来源：口径与样本\n:::\n\n',
  },
  {
    id: 'quote', label: '金句', hint: '一句值得被放大、署上名的话',
    text: ':::quote 署名\n一句值得被放大的话\n:::\n\n',
  },
  {
    id: 'steps', label: '步骤', hint: '序号由版式生成，插入新步骤不用重排',
    text: ':::steps 三步走\n1. 第一步\n2. 第二步\n3. 第三步\n:::\n\n',
  },
];
