// 图表配色：从 DesignToken.accent 派生色阶（施工图 §6.4）
// 铁律：与正文强调色同源、确定性、无随机抖动。
import { DesignToken } from '../types';

interface HSL { h: number; s: number; l: number }

function hexToHSL(hex: string): HSL {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let hue = 0;
  let sat = 0;
  if (d !== 0) {
    sat = d / (1 - Math.abs(2 * l - 1));
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: sat * 100, l: l * 100 };
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const v = l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return Math.round(255 * v).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// 从 token.color.accent 派生 n 色序列：黄金角 137.508° 保证系列间区分度
export function palette(token: DesignToken, n: number): string[] {
  const base = hexToHSL(token.color.accent);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const h = (base.h + i * 137.508) % 360;
    const s = clamp(base.s - i * 2, 35, 75);
    const l = clamp(base.l + (i % 3) * 7, 38, 62);
    out.push(hslToHex(h, s, l));
  }
  return out;
}

// 供校对：第一个派生色应与 accent 语义同源（同色相附近）
export function baseHue(token: DesignToken): number {
  return hexToHSL(token.color.accent).h;
}
