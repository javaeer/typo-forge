// 中文宽度模型 + 标签避让（施工图 §6.5）
// 零字体依赖的确定性估算；C4 可无缝升级为 opentype.js 精算。
// A2-1：字符分类与宽度系数已收敛到 src/metrics.ts 单一真源，这里只做 re-export，
// 不再维护第二套正则（旧实现与 metrics 在 727 个字符上逐字等价，chart 输出不变）。
import { charClass, charWidthFine, textWidthFine } from '../metrics';

export { charClass, charWidthFine as charWidth, textWidthFine as textWidth };
const textWidth = textWidthFine;   // 本地绑定供 ellipsize 使用

// 保留 isCJK 供外部潜在引用（同一分类规则）
export function isCJK(ch: string): boolean {
  return charClass(ch) === 'cjk' || charClass(ch) === 'fullwidth-punct' || charClass(ch) === 'emoji';
}

export function ellipsize(s: string, maxW: number, fontSize: number): string {
  if (textWidth(s, fontSize) <= maxW) return s;
  let out = '';
  for (const ch of s) {
    if (textWidth(out + '…', fontSize) > maxW) break;
    out += ch;
  }
  return out + '…';
}

export interface LabelState { text: string; visible: boolean }

// 贪心避让：首尾必留，中间按 step 抽取，保证不重叠
export function placeLabels(texts: string[], availH: number, fontH: number): LabelState[] {
  const slots = Math.max(2, Math.floor(availH / fontH));
  if (texts.length <= slots) return texts.map((text) => ({ text, visible: true }));
  const step = Math.ceil((texts.length - 1) / (slots - 1));
  return texts.map((text, i) => ({
    text,
    visible: i === 0 || i === texts.length - 1 || i % step === 0,
  }));
}
