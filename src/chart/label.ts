// 中文宽度模型 + 标签避让（施工图 §6.5）
// 零字体依赖的确定性估算；C4 可无缝升级为 opentype.js 精算。

export function isCJK(ch: string): boolean {
  return /[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef]/.test(ch);
}

export function charWidth(ch: string, fontSize: number): number {
  const cp = ch.codePointAt(0) || 0;
  if (cp > 0xffff || isCJK(ch)) return fontSize * 1.0;
  if (/[A-Z0-9]/.test(ch)) return fontSize * 0.62;
  if (/[a-z]/.test(ch)) return fontSize * 0.52;
  return fontSize * 0.3;
}

export function textWidth(s: string, fontSize: number): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch, fontSize);
  return w;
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
