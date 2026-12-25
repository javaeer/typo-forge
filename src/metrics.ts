// A2-1：字符宽度分类的单一真源。
//
// 以前 layout.ts 把所有非 CJK 字符一律按 0.55 字宽估算，chart/label.ts 另有一套
// （大写 0.62 / 小写 0.52 / 窄标点 0.3 / emoji 1.0）——两套规则各自演进必然漂移。
// 现在分类集中在这里，两个消费者共用 charClass()，只是精度档不同：
//   · coarse（layout 既有口径）：字节基线的守线，保持 v2.2 输出逐字不变；
//   · fine（chart + A2-2 长标题）：按字符类别精确估宽，逼近 Chromium 实绘。
// 分类规则只有这一份，改一处两边同步，不再出现"估算两套模型"。

export type CharClass =
  | 'cjk' | 'fullwidth-punct' | 'upper' | 'lower' | 'digit'
  | 'space' | 'narrow-punct' | 'emoji' | 'other';

const CJK = /[\u2e80-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f]/;
const FULLWIDTH_PUNCT = /[\uff00-\uffef]/;
// 注意：\u3000-\u303f 归入 cjk（系数 1.0），与旧 chart/label.isCJK 口径一致，保证 chart 字节不变
const NARROW_PUNCT = /[\u2000-\u206f.,;:!?、，。；：！？·—…'"“”‘’()（）\[\]【】]/;

/** 单一字符分类规则 —— layout 与 chart 共用 */
export function charClass(ch: string): CharClass {
  const cp = ch.codePointAt(0) || 0;
  if (cp > 0xffff) return 'emoji';
  if (FULLWIDTH_PUNCT.test(ch)) return 'fullwidth-punct';
  if (CJK.test(ch)) return 'cjk';
  if (ch === ' ') return 'space';
  if (/[A-Z]/.test(ch)) return 'upper';
  if (/[a-z]/.test(ch)) return 'lower';
  if (/[0-9]/.test(ch)) return 'digit';
  if (NARROW_PUNCT.test(ch)) return 'narrow-punct';
  return 'other';
}

/** 精细档宽度系数（chart 既有口径，保持其输出不变） */
const FINE: Record<CharClass, number> = {
  cjk: 1.0, 'fullwidth-punct': 1.0, emoji: 1.0,
  upper: 0.62, digit: 0.62, lower: 0.52,
  space: 0.3, 'narrow-punct': 0.3, other: 0.3,
};

/** 精细档单字宽（chart 用，与旧 chart/label.charWidth 行为一致） */
export function charWidthFine(ch: string, fontSize: number): number {
  return fontSize * FINE[charClass(ch)];
}

/** 精细档文本宽 */
export function textWidthFine(s: string, fontSize: number): number {
  let w = 0;
  for (const ch of s) w += charWidthFine(ch, fontSize);
  return w;
}

/** 兼容档单字宽（layout 既有口径：CJK=1，其余=0.55）——默认路径字节不变 */
export function charWidthCoarse(ch: string, fontSize: number): number {
  return CJK.test(ch) || FULLWIDTH_PUNCT.test(ch) ? fontSize : fontSize * 0.55;
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** 兼容档文本宽（layout 现有 textWidth 的行为，先解码基础 HTML 实体避免 &amp; 等被放大估宽） */
export function textWidthCoarse(s: string, fontSize: number): number {
  const plain = decodeBasicEntities(s.replace(/<[^>]+>/g, ''));
  let w = 0;
  for (const ch of plain) w += charWidthCoarse(ch, fontSize);
  return w;
}

/**
 * A2-2：标题确定性字号降档。
 * 估算行数（精细档，更接近实绘）→ 字号档位：1-2 行不降、3 行降 2 步、4 行及以上降 3 步并告警。
 * 短标题返回 1（默认路径字节不变）。线性步长 max(0.7, 1 - 0.12 * steps)。
 */
export function titleScaleFor(text: string, baseSize: number, contentW: number): { scale: number; lines: number; warn: boolean } {
  const plain = decodeBasicEntities(text.replace(/<[^>]+>/g, ''));
  const lines = Math.max(1, Math.ceil(textWidthFine(plain, baseSize) / Math.max(1, contentW)));
  if (lines <= 2) return { scale: 1, lines, warn: false };
  const steps = lines >= 5 ? 3 : lines - 1;
  return { scale: Math.max(0.7, 1 - 0.12 * steps), lines, warn: lines > 4 };
}
