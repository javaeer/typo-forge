// 图片装裱帧（v2.6）—— 单一真源：预设、白名单、解析、合并、几何
// 铁律：默认（plain）为零装裱、零旋转，imageFrameBox 退化为 imageBox，
//       renderer 不注入任何装裱 CSS —— 默认路径逐字节不变。
// 纯函数、零 IO、零随机；枚举与数值全部白名单，杜绝 CSS 注入。
import type { DesignToken } from '../types';

export const IMAGE_FRAME_KINDS = ['plain', 'sticky', 'polaroid', 'frame', 'card', 'tape'] as const;
export type ImageFrameKind = (typeof IMAGE_FRAME_KINDS)[number];

export const IMAGE_BORDER_KINDS = ['none', 'solid', 'double', 'dashed', 'mat'] as const;
export type ImageBorderKind = (typeof IMAGE_BORDER_KINDS)[number];

export const IMAGE_SHADOW_KINDS = ['none', 'soft', 'hard', 'lift'] as const;
export type ImageShadowKind = (typeof IMAGE_SHADOW_KINDS)[number];

export const IMAGE_TONES = ['yellow', 'pink', 'blue', 'green', 'white'] as const;
export type ImageTone = (typeof IMAGE_TONES)[number];

/** 单图 {...} 与全局参数共用的键白名单 */
export const IMAGE_FRAME_KEYS = [
  'frame', 'border', 'border-width', 'border-color', 'radius', 'pad', 'shadow', 'rotate', 'tone', 'tape',
] as const;

export interface ImageFrame {
  kind?: ImageFrameKind;
  border?: ImageBorderKind;
  borderWidth?: number;
  borderColor?: string;
  radius?: number;
  pad?: number;
  shadow?: ImageShadowKind;
  rotate?: number;
  tone?: ImageTone;
  tape?: boolean;
}

export interface FramePreset {
  border: ImageBorderKind;
  borderWidth: number;
  radius: number;   // -1 = 跟随 token.radius
  pad: number;
  shadow: ImageShadowKind;
  rotate: number;
  tone: ImageTone | '';
  tape: boolean;
}

export const IMAGE_FRAME_PRESETS: Record<ImageFrameKind, FramePreset> = {
  plain:    { border: 'none',  borderWidth: 0,  radius: -1, pad: 0,  shadow: 'none', rotate: 0,  tone: '',      tape: false },
  sticky:   { border: 'solid', borderWidth: 2,  radius: 2,  pad: 22, shadow: 'soft', rotate: -2, tone: 'yellow', tape: true  },
  polaroid: { border: 'none',  borderWidth: 0,  radius: 2,  pad: 18, shadow: 'soft', rotate: 3,  tone: 'white',  tape: false },
  frame:    { border: 'mat',   borderWidth: 16, radius: 2,  pad: 12, shadow: 'hard', rotate: 0,  tone: 'white',  tape: false },
  card:     { border: 'solid', borderWidth: 1,  radius: 12, pad: 14, shadow: 'soft', rotate: 0,  tone: 'white',  tape: false },
  tape:     { border: 'solid', borderWidth: 1,  radius: 0,  pad: 10, shadow: 'lift', rotate: -1, tone: '',      tape: true  },
};

export const IMAGE_TONE_COLORS: Record<ImageTone, string> = {
  yellow: '#FFF6CF', pink: '#FFE3EC', blue: '#E3F0FF', green: '#E6F5E3', white: '#FFFFFF',
};

/** 胶带装饰高度与拍立得宽下边增量（估算与渲染同源，改动两处一起变） */
export const TAPE_HEIGHT = 18;
export const POLAROID_EXTRA_BOTTOM = 28;

export const FRAME_MIN: Record<'border-width' | 'radius' | 'pad' | 'rotate', number> = {
  'border-width': 0, radius: 0, pad: 0, rotate: -15,
};
export const FRAME_MAX: Record<'border-width' | 'radius' | 'pad' | 'rotate', number> = {
  'border-width': 40, radius: 48, pad: 60, rotate: 15,
};
const HEX = /^#[0-9a-fA-F]{6}$/;

export interface ResolvedFrame {
  kind: ImageFrameKind;
  border: ImageBorderKind;
  borderWidth: number;
  borderColor: string;
  radius: number | null;   // null = 跟随 token.radius（plain 路径不输出圆角覆盖）
  pad: number;
  padX: number;            // 左右内扩（pad + borderWidth）
  padTop: number;          // 顶部内扩（含胶带）
  padBottom: number;       // 底部内扩（含拍立得宽下边）
  shadow: ImageShadowKind;
  rotate: number;
  tone: ImageTone | '';
  bg: string;              // 纸底色（'' = 透明）
  tape: boolean;
  tapeHeight: number;
  isPlain: boolean;
}

/** 校验并解析单图 {...} 参数串（不含花括号）；非法一律明确报中文错，不静默 */
export function parseImageFrameArgs(raw: string): ImageFrame {
  const out: ImageFrame = {};
  for (const seg of raw.split(',')) {
    const s = seg.trim();
    if (!s) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) throw new Error(`图片装裱参数应写成 键=值，收到：${s}`);
    const k = s.slice(0, eq).trim();
    const v = s.slice(eq + 1).trim();
    if (!(IMAGE_FRAME_KEYS as readonly string[]).includes(k)) {
      throw new Error(`未知图片装裱参数：${k}（可选 ${IMAGE_FRAME_KEYS.join(' ')}）`);
    }
    switch (k) {
      case 'frame':
        if (!(IMAGE_FRAME_KINDS as readonly string[]).includes(v)) throw new Error(`未知装裱帧：${v}（可选 ${IMAGE_FRAME_KINDS.join(' ')}）`);
        out.kind = v as ImageFrameKind;
        break;
      case 'border':
        if (!(IMAGE_BORDER_KINDS as readonly string[]).includes(v)) throw new Error(`未知外边框样式：${v}（可选 ${IMAGE_BORDER_KINDS.join(' ')}）`);
        out.border = v as ImageBorderKind;
        break;
      case 'shadow':
        if (!(IMAGE_SHADOW_KINDS as readonly string[]).includes(v)) throw new Error(`未知投影样式：${v}（可选 ${IMAGE_SHADOW_KINDS.join(' ')}）`);
        out.shadow = v as ImageShadowKind;
        break;
      case 'tone':
        if (!(IMAGE_TONES as readonly string[]).includes(v)) throw new Error(`未知纸底色：${v}（可选 ${IMAGE_TONES.join(' ')}）`);
        out.tone = v as ImageTone;
        break;
      case 'border-color':
        if (!HEX.test(v)) throw new Error(`边框色应为 #RRGGBB，收到：${v}`);
        out.borderColor = v;
        break;
      case 'tape':
        if (v !== '0' && v !== '1' && v !== 'true' && v !== 'false') throw new Error(`胶带开关应为 0/1，收到：${v}`);
        out.tape = v === '1' || v === 'true';
        break;
      case 'border-width':
      case 'radius':
      case 'pad':
      case 'rotate': {
        const n = Number(v);
        if (!Number.isFinite(n) || n < FRAME_MIN[k] || n > FRAME_MAX[k]) {
          throw new Error(`图片装裱参数 ${k} 须在 ${FRAME_MIN[k]}..${FRAME_MAX[k]} 之间，收到：${v}`);
        }
        const int = k !== 'rotate';
        if (int && !Number.isInteger(n)) throw new Error(`图片装裱参数 ${k} 须为整数，收到：${v}`);
        if (k === 'border-width') out.borderWidth = n;
        else if (k === 'radius') out.radius = n;
        else if (k === 'pad') out.pad = n;
        else out.rotate = n;
        break;
      }
    }
  }
  return out;
}

/**
 * 反向：ImageFrame → 单图 {...} 参数串（不含花括号）。与 parseImageFrameArgs 互逆。
 * 键序固定（frame,tone,border,border-width,border-color,shadow,radius,pad,rotate,tape），
 * 未设的键不输出 —— 表单往返稳定，默认（全空）返回空串、不写花括号。
 */
export function formatImageFrameArgs(frame: ImageFrame): string {
  const parts: string[] = [];
  const others: string[] = [];
  const push = (k: string, v: string | number | undefined) => {
    if (v !== undefined) others.push(`${k}=${v}`);
  };
  push('tone', frame.tone);
  push('border', frame.border);
  push('border-width', frame.borderWidth);
  push('border-color', frame.borderColor);
  push('shadow', frame.shadow);
  push('radius', frame.radius);
  push('pad', frame.pad);
  push('rotate', frame.rotate);
  if (frame.tape !== undefined) others.push(`tape=${frame.tape ? 1 : 0}`);
  // frame=plain 只有「同时设了别的参数」时才需要显式写出：
  // 否则全局默认是 sticky 时，单图的 plain 会被全局帧覆盖掉。
  if (frame.kind && (frame.kind !== 'plain' || others.length)) parts.push(`frame=${frame.kind}`);
  parts.push(...others);
  return parts.join(',');
}

/**
 * 全局默认 + 单图覆盖 + 帧预设 → 完整几何与 CSS 值。
 * 优先级：单图 > 全局 > 帧预设 > plain。
 */
export function resolveFrame(global?: ImageFrame, local?: ImageFrame, token?: DesignToken): ResolvedFrame {
  const kind: ImageFrameKind = local?.kind || global?.kind || 'plain';
  const p = IMAGE_FRAME_PRESETS[kind] || IMAGE_FRAME_PRESETS.plain;
  const pick = <K extends keyof ImageFrame>(key: K): ImageFrame[K] =>
    local?.[key] !== undefined ? local[key] : global?.[key] !== undefined ? global[key] : undefined;
  const border = pick('border') ?? p.border;
  const borderWidth = pick('borderWidth') ?? p.borderWidth;
  const radius = pick('radius') ?? p.radius;
  const pad = pick('pad') ?? p.pad;
  const shadow = pick('shadow') ?? p.shadow;
  const rotate = pick('rotate') ?? p.rotate;
  const tone = pick('tone') ?? p.tone;
  const tape = pick('tape') ?? p.tape;
  const borderColor = pick('borderColor')
    || (border === 'mat' && tone ? IMAGE_TONE_COLORS[tone] : '')
    || token?.color.border || '#D8D4CC';
  const bg = tone ? IMAGE_TONE_COLORS[tone] : (border === 'mat' ? IMAGE_TONE_COLORS.white : '');
  const tapeHeight = tape ? TAPE_HEIGHT : 0;
  return {
    kind, border, borderWidth, borderColor,
    radius: radius < 0 ? null : radius,
    pad,
    padX: pad + borderWidth,
    padTop: pad + borderWidth + tapeHeight,
    padBottom: pad + borderWidth + (kind === 'polaroid' ? POLAROID_EXTRA_BOTTOM : 0),
    shadow, rotate, tone, bg, tape, tapeHeight,
    isPlain: kind === 'plain' && border === 'none' && borderWidth === 0 && pad === 0
      && shadow === 'none' && rotate === 0 && !tape && !bg && radius < 0,
  };
}

/** 全局参数（--image-frame / --image-border / --image-rotate / --image-tone）→ ImageFrame */
export function frameFromGlobal(o: {
  imageFrame?: string; imageBorder?: string; imageRotate?: number; imageTone?: string;
}): ImageFrame | undefined {
  const f: ImageFrame = {};
  if (o.imageFrame) {
    if (!(IMAGE_FRAME_KINDS as readonly string[]).includes(o.imageFrame)) {
      throw new Error(`未知装裱帧：${o.imageFrame}（可选 ${IMAGE_FRAME_KINDS.join(' ')}）`);
    }
    f.kind = o.imageFrame as ImageFrameKind;
  }
  if (o.imageBorder) {
    if (!(IMAGE_BORDER_KINDS as readonly string[]).includes(o.imageBorder)) {
      throw new Error(`未知外边框样式：${o.imageBorder}（可选 ${IMAGE_BORDER_KINDS.join(' ')}）`);
    }
    f.border = o.imageBorder as ImageBorderKind;
  }
  if (o.imageTone) {
    if (!(IMAGE_TONES as readonly string[]).includes(o.imageTone)) {
      throw new Error(`未知纸底色：${o.imageTone}（可选 ${IMAGE_TONES.join(' ')}）`);
    }
    f.tone = o.imageTone as ImageTone;
  }
  if (o.imageRotate !== undefined) {
    const n = o.imageRotate;
    if (!Number.isFinite(n) || n < FRAME_MIN.rotate || n > FRAME_MAX.rotate) {
      throw new Error(`--image-rotate 须在 ${FRAME_MIN.rotate}..${FRAME_MAX.rotate} 之间，收到：${n}`);
    }
    f.rotate = n;
  }
  return Object.keys(f).length ? f : undefined;
}

/** 投影白名单 → 确定性 box-shadow（无任何用户输入拼接） */
export function frameShadowCSS(kind: ImageShadowKind, token?: DesignToken): string {
  const c = token?.color.muted || '#8A8175';
  switch (kind) {
    case 'soft': return `0 8px 26px ${c}55`;
    case 'hard': return `6px 6px 0 ${c}88`;
    case 'lift': return `0 3px 8px ${c}66, 0 14px 30px ${c}33`;
    default: return 'none';
  }
}
