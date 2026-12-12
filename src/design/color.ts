// OKLCH 色彩引擎（施工图 §4.2）—— 零依赖自实现，确定性、可复现
// 转换矩阵来自 Björn Ottosson 的 OKLab 标准，认知均匀色彩空间，
// 避免 HSL 在暗色相退化撞黑的问题（v0.4 饼图事故的根因）。

type RGB = [number, number, number]; // 0-255
type Linear = [number, number, number]; // 0-1
type OKLab = [number, number, number]; // L, a, b
type OKLCH = [number, number, number]; // L(0-1), C(0-0.4), H(0-360)

// ---------- sRGB gamma ----------
function srgbToLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
function linearToSrgb(x: number): number {
  const c = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

// ---------- hex ↔ RGB ----------
export function isHex(hex: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex.trim());
}

export function hexToRgb(hex: string): RGB {
  let h = hex.replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(rgb: RGB): string {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

// ---------- linear RGB ↔ OKLab（标准矩阵）----------
function linearToOklab([r, g, b]: Linear): OKLab {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}
function oklabToLinear([L, a, b]: OKLab): Linear {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

// ---------- OKLab ↔ OKLCH ----------
export function oklabToOklch([L, a, b]: OKLab): OKLCH {
  const C = Math.sqrt(a * a + b * b);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, H];
}
export function oklchToOklab([L, C, H]: OKLCH): OKLab {
  const h = (H * Math.PI) / 180;
  return [L, C * Math.cos(h), C * Math.sin(h)];
}

// ---------- 公开 API ----------
export function hexToOklch(hex: string): OKLCH {
  const rgb = hexToRgb(hex);
  const linear: Linear = [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
  return oklabToOklch(linearToOklab(linear));
}

export function oklchToHex(L: number, C: number, H: number): string {
  // clamp 到 sRGB 色域：降 C 直到所有通道落在 [0,1]（保持认知均匀）
  let c = Math.max(0, C);
  for (let i = 0; i < 40; i++) {
    const linear = oklabToLinear(oklchToOklab([L, c, H]));
    if (linear.every((v) => v >= -0.0001 && v <= 1.0001)) break;
    c *= 0.96;
  }
  const linear = oklabToLinear(oklchToOklab([L, c, H]));
  return rgbToHex([linearToSrgb(linear[0]), linearToSrgb(linear[1]), linearToSrgb(linear[2])]);
}

// WCAG 相对亮度与对比度（施工图 §4.2：accent/bg 对比度 ≥ 4.5:1）
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  const [r, g, b] = [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a), lb = relativeLuminance(b);
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

// 对比度不达标时，逐步提亮（或压暗）直到达标，返回调整后的 hex 与是否调整
export function ensureContrast(accent: string, bg: string, min = 4.5): { hex: string; adjusted: boolean } {
  if (contrastRatio(accent, bg) >= min) return { hex: accent, adjusted: false };
  const [, , H] = hexToOklch(accent);
  const bgL = hexToOklch(bg)[0];
  const goLighter = bgL < 0.5;
  let L = goLighter ? 0.6 : 0.4;
  for (let i = 0; i <= 40; i++) {
    const candidate = oklchToHex(L, 0.15, H);
    if (contrastRatio(candidate, bg) >= min) return { hex: candidate, adjusted: true };
    L += goLighter ? 0.01 : -0.01;
    if (L < 0 || L > 1) break;
  }
  // 兜底：纯黑或纯白必然达标
  return { hex: goLighter ? '#FFFFFF' : '#000000', adjusted: true };
}

// 黄金角配色派生（施工图 §4.2）：从主色相旋转，明度阶梯防撞黑
const GOLDEN_ANGLE = 137.508;
export function derivePalette(hue: number, count: number, baseAccent?: string): string[] {
  const out: string[] = [];
  const baseL = baseAccent ? hexToOklch(baseAccent)[0] : 0.62;
  for (let i = 0; i < count; i++) {
    // 明度阶梯：在 0.42~0.78 之间循环，绝不退化撞黑
    const slot = i % 5;
    const L = Math.max(0.38, Math.min(0.82, baseL + ((slot - 2) * 0.09)));
    const C = slot === 0 ? 0.16 : 0.13; // 主色更饱和
    const H = (hue + i * GOLDEN_ANGLE) % 360;
    out.push(oklchToHex(L, C, H));
  }
  return out;
}
