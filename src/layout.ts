// ③+④ 设计层 + 排版引擎：版式决策、高度估算、分页
import { Block, DesignToken, LayoutPlan, LayoutSlot, StatParts, ListItem } from './types';
import { Plugin, applyVariantPlugins } from './plugin';
import { chartHeight } from './chart/render';
import { textWidthCoarse, titleScaleFor, charWidthCoarse } from './metrics';
import { typeSizes, subsectionSize } from './design/type-parts';
import { resolveFrame, type ImageFrame, type ResolvedFrame } from './design/image-frame';
import { densityMultiplier } from './design/recipe';

/**
 * A1-3：单块溢出是可诊断的硬错误，不是"塞进页面被页脚裁掉"的静默事故。
 * 带结构化 detail，CLI/Studio/check 都能按字段渲染，错误码 LAYOUT_OVERFLOW 供 B4 复用。
 */
export interface OverflowDetail {
  blockType: string;
  variant: string;
  line?: number;        // 0-based 源码行（展示时 +1）
  estimated: number;
  usable: number;
  suggestion: string;
}

export class LayoutOverflowError extends Error {
  readonly code = 'LAYOUT_OVERFLOW';
  constructor(readonly detail: OverflowDetail) {
    const at = detail.line !== undefined ? `源码第 ${detail.line + 1} 行` : '源码位置未知';
    super(`排版溢出：${detail.blockType} 块估算 ${Math.round(detail.estimated)}px，超过页面可用 ${Math.round(detail.usable)}px（${at}）。${detail.suggestion}`);
    this.name = 'LayoutOverflowError';
  }
}

/** 按块类型给出可操作建议（不是一句"内容太长"就完事） */
export function overflowSuggestion(blockType: string, variant: string): string {
  if (blockType === 'code') return '请按空行或语句手动分成多个代码块，或开启代码块分页（A3）。';
  if (blockType === 'table') return '请减少列数或拆成多张表，宽表降级见 check 诊断。';
  if (blockType === 'heading') return '标题过长：请拆成标题 + 正文，或缩短标题文字。';
  if (blockType === 'list') return '嵌套层级过深：请减少层级或拆成多个列表。';
  if (variant.startsWith('chart-')) return '图表过高：请减少类别数或换用更宽松的画幅。';
  if (blockType === 'image') return '图片过高：请压缩图片或换用更宽松的画幅。';
  return '请把这段内容拆成多个段落，或换用更高的画幅。';
}

const DIRECTIVE_VARIANT = { stat: 'stat', quote: 'quote-hero', steps: 'steps' } as const;

export function decideVariant(block: Block, plugins: Plugin[] = []): string {
  const a = block.annotate;
  let variant: string;
  // 分页符不是内容，插件也不该给它套版式
  if (block.type === 'page-break') return 'page-break';
  // 图片 / 图表 / 表格 / 指令的版式由自身结构决定，不依赖语义标注（没标注也绝不能退化成正文）
  if (block.type === 'image') variant = 'image';
  else if (block.type === 'table' && block.table) variant = 'table';
  else if (block.type === 'chart' && block.chart) variant = 'chart-' + block.chart.type;
  else if (block.type === 'directive' && block.directive) variant = DIRECTIVE_VARIANT[block.directive.kind];
  // 引用内含块级元素（表格/列表/代码/嵌套引用）：走容器版式，内部逐块渲染（§23）
  else if (block.type === 'quote' && block.children?.length) variant = 'quote-nest';
  // 定义列表与文末注：结构决定版式（§24 批次 C）
  else if (block.type === 'deflist' && block.defList?.length) variant = 'deflist';
  else if (block.type === 'footnotes' && block.footnotes?.length) variant = 'footnotes';
  else if (!a) variant = 'prose';
  else {
    switch (block.type) {
      case 'heading': variant = block.level === 1 ? 'cover' : (block.level === 2 ? 'section' : 'subsection'); break;
      case 'list': variant = a.intent === 'sequence' ? 'numbered-list' : 'bullet-list'; break;
      case 'quote': variant = 'pull-quote'; break;
      case 'code': variant = 'code-block'; break;
      case 'table': variant = 'table'; break;
      case 'chart': variant = 'chart-' + (block.chart?.type || 'bar'); break;
      case 'divider': variant = 'divider'; break;
      case 'paragraph': variant = a.intent === 'evidence' ? 'callout' : 'prose'; break;
      default: variant = 'prose';
    }
  }
  return applyVariantPlugins(block, variant, plugins);
}

// ===== 指令块度量：估算与实绘的唯一真源（renderer 按此生成 CSS，layout 按此累加高度）=====

/** 「数字 + 单位」拆分：87% → 87 / %；2.4× → 2.4 / ×；￥1,200 → ￥1,200 / '' */
export function splitStat(value: string): StatParts {
  const v = value.trim();
  const m = v.match(/^([^\d]*[\d.,]*\d)(.*)$/);
  return m ? { num: m[1], unit: m[2].trim() } : { num: v, unit: '' };
}

export function statMetrics(token: DesignToken) {
  const z = typeSizes(token);
  return {
    numSize: z.statNum, unitSize: z.statUnit,
    labelSize: z.statLabel, noteSize: z.statNote,
    padTop: 20, gapTop: 20, gapNote: 10,
    numLH: 1.05, labelLH: 1.55, noteLH: 1.6,
  };
}

export function quoteMetrics(token: DesignToken) {
  const z = typeSizes(token);
  return {
    size: z.quoteHero, lh: 1.5,
    citeSize: z.quoteCite, citeGap: 28, smallSize: z.statNote, padTop: 8,
  };
}

/** 密度档生效后的实际行高（normal 下 lineHeightMul=1，与原值完全一致） */
export function effectiveLineHeight(token: DesignToken): number {
  const mul = token.recipe ? densityMultiplier(token.recipe.density).lineHeightMul : 1;
  return token.type.lineHeight * mul;
}

export function stepsMetrics(token: DesignToken) {
  const z = typeSizes(token);
  return {
    size: z.stepsBody, lh: effectiveLineHeight(token),
    marker: 36, markerSize: z.stepsMarker, gap: 26, titleGap: 20, titleSize: z.stepsTitle,
  };
}

// 定义列表 / 文末注的度量：估算与实绘同源（§24 批次 C）
export function defMetrics(token: DesignToken) {
  const z = typeSizes(token);
  return {
    termSize: z.defTerm, defSize: z.defBody, noteSize: z.footnote,
    lh: effectiveLineHeight(token), indent: 28,
    gap: 8, itemGap: 18, noteGap: 8,
    noteTitleH: z.footnoteTitle * 1.4,
  };
}

// 表格度量：估算与实绘的唯一真源（renderer 按此写 CSS，这里按此累加高度）
export function tableMetrics(token: DesignToken) {
  const z = typeSizes(token);
  return {
    size: z.table,                      // 表格字号比正文略小：表格本来就密
    headSize: z.tableHead,
    padX: 14, padY: 12, lh: 1.5,
    borderW: 1,
  };
}

// 列表缩进：估算与实绘同源（渲染层每层缩进 40px，估算按同一数字折行）
export const LIST_INDENT = 40;

/**
 * 表格列宽（v1.3 批次 B）：按各列最长内容分配，不再等分。
 *
 * 等分的问题在真实表格里很刺眼：`| 项目 | 说明 |` 两列各占一半，说明列被压成
 * 四行竖排、项目列却空着一大片。按内容定宽之后，「窄列窄、宽列宽」才是人排的样子。
 *
 * 三条约束，缺一条就会出事故：
 *   ① 每列至少 8% —— 否则一个 30 字的长句列会把别的列压成 0，直接看不见；
 *   ② 单列最多 55% —— 否则短表里唯一的长列吃满，表格看起来只有一列；
 *   ③ 结果按**像素**返回 —— 百分比在小数上取整会漂，估算和实绘就对不上了。
 *
 * 渲染层把这里的像素值写进 `<colgroup>`，估算层拿同一份算折行 —— 一个数，两处用。
 */
export const TABLE_MIN_COL_RATIO = 0.08;
export const TABLE_MAX_COL_RATIO = 0.55;

/**
 * 列宽**比例**（0-1，和为 1）—— 估算与实绘的唯一真源。
 * 渲染层拿它写 `<colgroup>` 的百分比，估算层乘内容宽得像素。
 * 两层都必须从这个比例出发，才能保证「算 3 行、画 3 行」。
 */
export function tableColRatios(head: string[], rows: string[][], size: number): number[] {
  const n = Math.max(1, head.length);
  if (n === 1) return [1];
  // 自然宽度：该列最长那条内容的像素宽（含表头），下限给 2 个汉字
  const natural = head.map((h, k) =>
    Math.max(size * 2, textWidth(h, size), ...rows.map((r) => textWidth(r[k] ?? '', size))),
  );
  const sum = natural.reduce((a, b) => a + b, 0) || 1;
  // 边界要跟着列数走，否则可行域会空：
  //   · 列特别多（>12）时下限 8% 加起来已超 100%，放宽到 1/n；
  //   · 只有两列时上限 55% 会把"一长一短"压成 45/55，看起来还是等分 —— 两列放到 82%。
  const minR = Math.min(TABLE_MIN_COL_RATIO, 1 / n);
  const maxR = n === 2 ? 0.82 : Math.max(TABLE_MAX_COL_RATIO, 1 / n);
  let r = natural.map((w) => w / sum);
  // 夹逼 + 补偿的迭代：
  // 光 clamp 再归一会把上限吃掉（[0.13, 0.87] clamp 成 [0.08, 0.55] 归一后又回到 [0.13, 0.87]），
  // 所以每轮把「缺的份额」只分给还有余量的列，几轮就收敛。
  const movable = (diff: number) => r.map((x) => (diff > 0 ? x < maxR - 1e-9 : x > minR + 1e-9));
  for (let it = 0; it < 8; it++) {
    r = r.map((x) => Math.min(maxR, Math.max(minR, x)));
    const diff = 1 - r.reduce((a, b) => a + b, 0);
    if (Math.abs(diff) < 1e-12) break;
    const flags = movable(diff);
    const mSum = r.reduce((a, x, k) => a + (flags[k] ? x : 0), 0);
    if (mSum <= 1e-12) break;
    r = r.map((x, k) => (flags[k] ? x + diff * (x / mSum) : x));
  }
  return r;
}

/**
 * A3-2：宽表可读性诊断。列数超阈值或最窄列不足 4 个汉字宽时给出降级建议。
 * 纯函数、确定性，check 规则引擎与 manifest 共用。
 */
export function wideTableDiagnosis(table: { head: string[]; rows: string[][] }, token: DesignToken): {
  columns: number; minColWidth: number; minReadable: number; tooWide: boolean; suggestion: string;
} {
  const m = tableMetrics(token);
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const widths = tableColWidths(table.head, table.rows, cw, m.size);
  const columns = Math.max(1, table.head.length);
  const minColWidth = Math.min(...widths);
  const minReadable = m.size * 4;   // 4 个正文汉字宽
  const tooWide = columns >= 12 || minColWidth < minReadable;
  const suggestion = columns >= 12
    ? `表格 ${columns} 列过宽：建议分栏续表（保留主键列）、转置，或换用横向画幅。`
    : `最窄列约 ${Math.round(minColWidth)}px（不足 4 字）：建议合并窄列或缩短表头。`;
  return { columns, minColWidth, minReadable, tooWide, suggestion };
}

/** 列宽像素（估算用）：比例 × 内容宽，取整后把误差补给最宽的一列 */
export function tableColWidths(head: string[], rows: string[][], contentW: number, size: number): number[] {
  if (Math.max(1, head.length) === 1) return [contentW];
  const px = tableColRatios(head, rows, size).map((r) => Math.round(contentW * r));
  const diff = contentW - px.reduce((a, b) => a + b, 0);
  if (diff) {
    let widest = 0;
    for (let k = 1; k < px.length; k++) if (px[k] > px[widest]) widest = k;
    px[widest] += diff;
  }
  return px;
}

// 估算用：把带标签的 IR 文本折成行数
//
// 按**像素宽度**算，不按字符数：一个汉字占一个字号的宽，一个拉丁字母约占 0.55 个。
// A2-1：分类规则收敛到 metrics.ts 单一真源；这里用 coarse 档（与旧口径逐字等价），
// 保证默认路径字节不变。chart 用 fine 档，两套规则不再漂移。
export function textWidth(text: string, size: number): number {
  return textWidthCoarse(text, size);
}

export function wrapLines(text: string, size: number, contentW: number): number {
  return Math.max(1, Math.ceil(textWidth(text, size) / Math.max(1, contentW)));
}

/** C1：封面标题度量（估算与实绘唯一真源）—— 基准字号统一取 scale[4]，不再与 scale[5] 打架 */
export function coverTitleMetrics(token: DesignToken): { titleSize: number; contentW: number } {
  return { titleSize: typeSizes(token).coverTitle, contentW: token.canvas.width - token.space.cardPadding * 2 };
}

/** C2：段落里的 <br> 必须分段估行；无 <br> 时与 wrapLines 逐字等价（默认路径不变） */
export function blockLineCount(text: string, size: number, width: number): number {
  const segs = text.split(/<br\s*\/?>/i);
  if (segs.length === 1) return wrapLines(text, size, width);
  return segs.reduce((n, seg) => n + Math.max(1, Math.ceil(textWidth(seg, size) / Math.max(1, width))), 0);
}

/**
 * C4：按「HTML 安全切点」拆句。直接对已渲染 HTML 做正则切分会腰斩标签/属性/实体
 * （`href="...?a=1;b=2"`、半截 `<strong>`）。这里扫描器跟踪标签栈与实体，
 * 只在文本节点里的句末标点 / 换行 / <br> 处给候选切点，并为每个切点补齐：
 * head 末尾闭合当前打开的行内标签、tail 开头重新打开它们。
 */
export function safeSentenceCuts(html: string): { at: number; closes: string; opens: string }[] {
  const cuts: { at: number; closes: string; opens: string }[] = [];
  const stack: { name: string; open: string }[] = [];
  const snap = (at: number) => ({
    at,
    closes: stack.slice().reverse().map((s) => `</${s.name}>`).join(''),
    opens: stack.map((s) => s.open).join(''),
  });
  let i = 0;
  while (i < html.length) {
    const ch = html[i];
    if (ch === '<') {
      const end = html.indexOf('>', i);
      if (end < 0) { i++; continue; }
      const raw = html.slice(i, end + 1);
      if (/^<\//.test(raw)) {
        const name = raw.slice(2, -1).trim().toLowerCase();
        for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name === name) { stack.splice(k, 1); break; }
      } else if (/^<[a-zA-Z]/.test(raw)) {
        const m = /^<([a-zA-Z][a-zA-Z0-9]*)/.exec(raw);
        const name = m ? m[1].toLowerCase() : '';
        if (name === 'br') cuts.push(snap(end + 1));
        else if (!/\/>$/.test(raw) && !['img', 'hr', 'input'].includes(name)) stack.push({ name, open: raw });
      }
      i = end + 1;
      continue;
    }
    if (ch === '&') {
      const semi = html.indexOf(';', i);
      if (semi > i && semi - i <= 12 && /^&[#\w]+;$/.test(html.slice(i, semi + 1))) { i = semi + 1; continue; }
    }
    if ('。！？!?；;\n'.includes(ch)) {
      let j = i + 1;
      while (j < html.length && '。！？!?；;\n'.includes(html[j])) j++;
      cuts.push(snap(j));
      i = j;
      continue;
    }
    i++;
  }
  return cuts;
}

/**
 * C5：代码块的「视觉行」—— pre-wrap 会把超宽长行折行，估算与拆分都必须按同一口径。
 * 返回每个视觉行对应的源码结束偏移，供拆分时按视觉行边界切（必要时切在长行中间）。
 */
export function codeVisualLines(text: string, fontSize: number, innerW: number): { text: string; end: number }[] {
  const out: { text: string; end: number }[] = [];
  const w = Math.max(1, innerW);
  let offset = 0;
  for (const raw of text.split('\n')) {
    if (!raw) { out.push({ text: '', end: offset }); offset += 1; continue; }
    let cur = '';
    let curW = 0;
    let consumed = 0;
    for (const ch of raw) {
      const cw = charWidthCoarse(ch, fontSize);
      if (cur && curW + cw > w) {
        out.push({ text: cur, end: offset + consumed });
        cur = ''; curW = 0;
      }
      cur += ch; curW += cw; consumed += ch.length;
    }
    out.push({ text: cur, end: offset + consumed });
    offset += raw.length + 1; // 跳过换行符
  }
  return out;
}

/**
 * 图片占位盒子：估算与渲染同源（改一处两处同时变，绝不出现「算 300 画 500」）。
 * 宽吃满内容区，高按原图宽高比，上限画布高的 62%（否则一页只剩一张图）。
 */
export function imageBox(img: { width: number; height: number }, token: DesignToken): { width: number; height: number } {
  const w = token.canvas.width - token.space.cardPadding * 2;
  const ratio = img.width > 0 && img.height > 0 ? img.height / img.width : 0.62;
  const maxH = Math.round(token.canvas.height * 0.62);
  return { width: w, height: Math.min(Math.round(w * ratio), maxH) };
}

/**
 * 图片装裱盒：估算与渲染同源（v2.6）。
 * 在 imageBox 之上叠加装裱内衬/边框/胶带/题注，再按旋转角算外接矩形，
 * 若超过内容区宽度则整体等比缩小，保证「算多少、画多少」，旋转不压字不裁切。
 * plain 帧时退化为 imageBox + 原题注公式，默认路径逐字节不变。
 */
export interface ImageFrameBox {
  width: number;         // 外层槽位预留宽（含旋转外接矩形）
  height: number;        // 外层槽位预留高（含旋转外接矩形，含题注）
  figureWidth: number;   // figure 自身宽（border-box）
  figureHeight: number;  // figure 自身高（border-box）
  imgWidth: number;      // img 显示宽
  imgHeight: number;     // img 显示高
  capWidth: number;      // 题注可用宽
  capHeight: number;     // 题注高（含上边距）；0 = 无题注
  rotate: number;        // 旋转角（度）
  fitted: ResolvedFrame; // 解析后的装裱参数
  scaleK: number;        // 为适配内容区宽度所做的等比缩小
}

export function imageFrameBox(
  img: { width: number; height: number },
  token: DesignToken,
  localFrame?: ImageFrame,
  captionText?: string,
): ImageFrameBox {
  const fitted = resolveFrame(token.imageFrame, localFrame, token);
  const base = imageBox(img, token);
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const capSize = typeSizes(token).caption;
  // plain 路径与旧公式逐字一致：题注宽度 = 图盒宽，字号 caption，行高 1.6，上边距 16
  const capWidth = Math.max(1, base.width - (fitted.isPlain ? 0 : fitted.padX * 2));
  const capLines = captionText ? wrapLines(captionText, capSize, capWidth) : 0;
  const capMargin = fitted.isPlain ? 16 : Math.round(12 * (token.canvas.width / 1080));
  const capHeight = capLines ? capLines * capSize * 1.6 + capMargin : 0;

  const imgWidth = base.width;
  const imgHeight = base.height;
  const figureWidth = imgWidth + fitted.padX * 2;
  const figureHeight = imgHeight + capHeight + fitted.padTop + fitted.padBottom;

  const rad = Math.abs(fitted.rotate) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const outerW = figureWidth * cos + figureHeight * sin;
  const outerH = figureWidth * sin + figureHeight * cos;
  // 装裱与旋转后不得超出内容区宽度；等比缩放所有线性尺寸（含题注字号交给 CSS 的 transform 缩放）
  const scaleK = outerW > cw ? cw / outerW : 1;
  const k = (n: number) => Math.round(n * scaleK);
  return {
    width: Math.round(outerW * scaleK),
    height: Math.round(outerH * scaleK),
    figureWidth: k(figureWidth),
    figureHeight: k(figureHeight),
    imgWidth: k(imgWidth),
    imgHeight: k(imgHeight),
    capWidth: k(capWidth),
    capHeight: k(capHeight),
    rotate: fitted.rotate,
    fitted,
    scaleK,
  };
}

/**
 * 引用内部的 token：可用宽度收窄 44px（border-left 8 + padding-left 36）。
 * 估算与渲染都从这里取，改一处两处一起变。
 */
export function quoteInnerToken(token: DesignToken): DesignToken {
  return { ...token, canvas: { ...token.canvas, width: token.canvas.width - 44 } };
}

/** 块与块之间的固定间距（与 .slot 的 margin-bottom 同源，含密度档倍率） */
export function slotGap(token: DesignToken): number {
  const mul = token.recipe ? densityMultiplier(token.recipe.density).slotGapMul : 1;
  return Math.round(token.space.unit * 3.5 * mul);
}

/**
 * 确定性高度估算：基于字符数与字阶，无随机、无测量波动。
 *
 * v1.0 修正的重点在这里：以前每个分支都在末尾 `+ pad`，而 pad 是 cardPadding（90px）——
 * 那是**画布内边距**，不是块高。结果每个块白送 90px，一屏两次误判就挤掉一整页，
 * 「页面空一半」的真凶就是它。现在各分支只算块自身高度，末尾统一加 slotGap（28px）。
 */
export function estimateHeight(slot: Omit<LayoutSlot, 'estimated'>, token: DesignToken, plugins: Plugin[] = []): number {
  const { block, variant } = slot;
  const z = typeSizes(token);
  const captionSize = z.caption;
  const bodySize = z.body;
  const pad = token.space.cardPadding;
  const cw = token.canvas.width - pad * 2;
  const gap = slotGap(token);
  const lines = (t: string, size: number) => wrapLines(t, size, cw);

  // 分页符不占高度：它在分页时被消费掉，不进入任何一页
  if (variant === 'page-break') return 0;
  // 图表块：与渲染共用同一高度公式，保证估算=实绘
  if (variant.startsWith('chart-') && block.chart) {
    return chartHeight(block.chart, token, cw) + gap;
  }
  // 图片块：plain 走旧公式（逐字节不变）；装裱帧走 imageFrameBox，估算与实绘同源
  if (variant === 'image' && block.image) {
    const fitted = resolveFrame(token.imageFrame, block.image.frame, token);
    if (fitted.isPlain) {
      const box = imageBox(block.image, token);
      const capLines = block.text ? wrapLines(block.text, captionSize, box.width) : 0;
      const cap = capLines ? capLines * captionSize * 1.6 + 16 : 0;
      return box.height + cap + gap;
    }
    return imageFrameBox(block.image, token, block.image.frame, block.text).height + gap;
  }
  // 指令块：三处高度全部由 metrics 推出，改字号只改一处
  if (variant === 'stat' && block.directive) {
    const m = statMetrics(token);
    const d = block.directive;
    const numStr = splitStat(d.value).num;
    return m.padTop + Math.max(1, lines(numStr, m.numSize)) * m.numSize * m.numLH + m.gapTop
      + blockLineCount(d.label, m.labelSize, cw) * m.labelSize * m.labelLH
      // C8：note 按实际折行数估高（以前固定 1 行，长注释会侵入页脚）
      + (d.note ? m.gapNote + blockLineCount(d.note, m.noteSize, cw) * m.noteSize * m.noteLH : 0)
      + gap;
  }
  if (variant === 'quote-hero' && block.directive) {
    const m = quoteMetrics(token);
    const n = block.text.split('\n').reduce((s2, l) => s2 + blockLineCount(l, m.size, cw), 0);
    return m.padTop + Math.max(1, n) * m.size * m.lh
      + (block.directive.value ? m.citeGap + blockLineCount(block.directive.value, m.citeSize, cw) * m.citeSize * 1.5 : 0)
      + gap;
  }
  if (variant === 'steps' && block.directive) {
    const m = stepsMetrics(token);
    const innerW = cw - m.marker - 20;
    const d = block.directive;
    const head = d.value ? blockLineCount(d.value, m.titleSize, cw) * m.titleSize * 1.5 + m.titleGap : 0;
    const items = d.items.reduce((s2, it, idx) => {
      const h = Math.max(m.marker, blockLineCount(it, m.size, innerW) * m.size * m.lh);
      return s2 + h + (idx < d.items.length - 1 ? m.gap : 0);
    }, 0);
    return head + items + gap;
  }
  // 定义式列表：术语一行 + 每条定义各占若干行（缩进吃掉 28px 可用宽度）
  if (variant === 'deflist' && block.defList) {
    const m = defMetrics(token);
    const defW = cw - m.indent;
    let h = 0;
    let lastTerm: string | null = null;
    for (const it of block.defList) {
      // 同一术语的多条定义只算一次术语行（渲染层也只出一个 <dt>）
      if (it.term !== lastTerm) {
        h += (lastTerm === null ? 0 : m.itemGap) + Math.max(1, blockLineCount(it.term, m.termSize, cw)) * m.termSize * 1.5;
        lastTerm = it.term;
      }
      h += m.gap + Math.max(1, blockLineCount(it.def, m.defSize, defW)) * m.defSize * m.lh;
    }
    return h + gap;
  }
  // 文末注：小标题 + 每条一行或多行
  if (variant === 'footnotes' && block.footnotes) {
    const m = defMetrics(token);
    const body = block.footnotes.reduce(
      (s2, n) => s2 + Math.max(1, blockLineCount(n.text, m.noteSize, cw - m.indent)) * m.noteSize * 1.6 + m.noteGap, 0);
    return m.noteTitleH + m.gap + body + gap;
  }
  switch (variant) {
    case 'cover': {
      // kicker（正文长 + 28 下边距）+ 标题 + 装饰块（上边距 48 + 6 高）
      const kicker = z.kicker * 1.4 + 28;
      const rule = 48 + 6;
      // A2-2：长标题确定性降档，估算与渲染共用 titleScaleFor + coverTitleMetrics（同源 scale[4]）。
      // scale=1（1-2 行）时完全走旧路径，字节不变；仅长标题降档。
      const cm = coverTitleMetrics(token);
      const ts = titleScaleFor(block.text, cm.titleSize, cm.contentW);
      if (ts.scale === 1) return kicker + lines(block.text, cm.titleSize) * cm.titleSize * 1.35 + rule + gap;
      const titleSize = cm.titleSize * ts.scale;
      const titleLines = Math.max(1, Math.ceil(textWidth(block.text, titleSize) / cm.contentW));
      return kicker + titleLines * titleSize * 1.35 + rule + gap;
    }
    case 'section':
      // h2 行高 1.4，无内外边距（装饰线用 border-left，不占高度）
      return lines(block.text, z.h2) * z.h2 * 1.4 + gap;
    case 'subsection': {
      // C2：h3/h4 独立字阶与轻量装饰（与 buildPageCSS 的 subsectionSize 同源）
      const hs = subsectionSize(token);
      return lines(block.text, hs) * hs * 1.45 + Math.round(z.chrome * 0.6) + gap;
    }
    case 'table': {
      // 表格高度：表头 + 各行；每行按「该行最挤的格子折成几行」算
      if (!block.table) return 120;
      const m = tableMetrics(token);
      // 列宽按内容权重分配（v1.3 批次 B），与渲染层的 <colgroup> 同一份像素值。
      // 仍按等分算的话，宽列会被估少、窄列被估多，表格挨着页脚时溢出保护就失效了。
      const widths = tableColWidths(block.table.head, block.table.rows, cw, m.size);
      const rowH = (cells: string[], fontSize = m.size) => {
        const n = cells.reduce((mx, c, k) => Math.max(mx, wrapLines(c, fontSize, Math.max(24, widths[k] - m.padX * 2))), 1);
        return n * fontSize * m.lh + m.padY * 2;
      };
      const head = rowH(block.table.head, m.headSize) + 2;                  // 表头下 2px 强调线（用表头字号）
      const rest = block.table.rows.reduce((s2, r) => s2 + rowH(r, m.size) + 1, 0); // 每行一条 1px 分隔
      return head + rest + gap;
    }
    case 'numbered-list':
    case 'bullet-list': {
      // 嵌套列表：每层缩进吃掉 40px 可用宽度，折行数要跟着变，否则深层长条目会溢出
      const list = block.listTree;
      if (list && list.length) {
        // 与 splitBlock 共用 listItemHeight：拆页时切在哪里，估算就得算到哪
        return list.reduce((s2, it) => s2 + listItemHeight(it, token), 0) + gap;
      }
      return (block.items?.length || 1) * (bodySize * effectiveLineHeight(token) + 18) + gap;
    }
    case 'quote-nest': {
      // 引用容器：左边条 8px + 左内边距 36px = 吃掉 44px 可用宽度，
      // 内部块按收窄后的宽度重新折行，否则估算与实际差一大截（坑 23-c）；
      // C11：plugins 必须透传，否则引用内块的插件变体与顶层不一致
      const inner = quoteInnerToken(token);
      const kids = block.children || [];
      const innerH = kids.reduce(
        (s2, c) => s2 + estimateHeight({ block: c, variant: decideVariant(c, plugins) }, inner, plugins), 0);
      return 32 + innerH + gap;   // 32 = blockquote 上下各 16 内边距
    }
    case 'pull-quote': {
      // blockquote：字号 z.quote（默认 body+2）、上下各 16 padding；C6 行高取 effectiveLineHeight（与实绘 CSS 同源）
      const n = block.text.split('\n').reduce((s2, l) => s2 + blockLineCount(l, z.quote, cw - 36), 0);
      return Math.max(1, n) * z.quote * effectiveLineHeight(token) + 32 + gap;
    }
    case 'code-block': {
      // pre：上下各 36 内边距，代码字号 × 1.6 行高；C5 按视觉行（pre-wrap 折行）估高
      const n = codeVisualLines(block.text, z.code, cw - 72).length;
      // A3-1：续页"代码续"标记高度（与渲染 CSS 同源，只在续块出现）
      const cont = block.codeContinued ? Math.round(z.code * 1.4 + 8) : 0;
      return n * z.code * 1.6 + 72 + cont + gap;
    }
    case 'divider':
      // 一条 2px 线 + 上下各 24 外边距
      return 2 + 48 + gap;
    case 'callout': {
      // 32 内边距 ×2 + 6 顶部强调线；段落内 <br> 分段估行
      // C3：.callout 左右各 32px 内边距，估行宽度必须扣掉 64px，否则长文本提前换行、估算偏矮
      const n = blockLineCount(block.text, z.callout, cw - 64);
      return n * z.callout * effectiveLineHeight(token) + 64 + 6 + gap;
    }
    default: {
      // 正文：行数按像素宽折，只用行数 × 行高，不再预扣任何画布内边距；
      // C2：<br> 分段求和（多行短标签不再被按总宽估成 1 行）
      return blockLineCount(block.text, bodySize, cw) * bodySize * effectiveLineHeight(token) + gap;
    }
  }
}

/** 单项列表高度（估算与跨页拆分共用同一把尺） */
export function listItemHeight(it: ListItem, token: DesignToken): number {
  const z = typeSizes(token);
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const size = it.depth > 0 ? z.nestedList : z.body;
  // 深层缩进不得把可用宽压成 1px 导致估算爆炸，保底一个字宽
  const w = Math.max(size, cw - LIST_INDENT * it.depth - 64);
  return Math.max(1, wrapLines(it.text, size, w)) * size * effectiveLineHeight(token) + 18;
}

/**
 * 把一个块拆成「这页放得下的」和「剩下的」。
 *
 * 为什么必须能做这件事：列表和表格是长文档里最大的块，整块不可拆时，
 * 放不下就整块换页 —— 上一页底部会留下四五百像素的空白。
 * 只拆 list / table，且要求「每边至少两项（行）」，宁可不拆也不拆出碎片。
 */
export function splitBlock(block: Block, token: DesignToken, maxH: number, plugins: Plugin[] = []): { head: Block; tail: Block } | null {
  const gap = slotGap(token);
  const cw = token.canvas.width - token.space.cardPadding * 2;

  // A1-3：超长正文段落按「视觉行（句子边界）」拆分，各留至少 2 行。
  // 句子边界优先取中英文句末标点，拆不出句子再按码点切，保证任何正文块都能安全跨页，
  // 而不是整块塞进一页被页脚裁掉。默认文档段落都装得下，不会走这里。
  if (block.type === 'paragraph' && !block.image && !block.table) {
    const isCallout = decideVariant(block, plugins) === 'callout';
    const z = typeSizes(token);
    const fontSize = isCallout ? z.callout : z.body;
    const textW = isCallout ? Math.max(1, cw - 64) : cw;
    const padH = isCallout ? 70 : 0;
    const lineH = effectiveLineHeight(token);
    const hOf = (s: string) => blockLineCount(s, fontSize, textW) * fontSize * lineH + padH;
    // C4：用 HTML 安全切点，不再对已渲染 HTML 直接正则切（会腰斩标签/属性/实体）
    const cuts = safeSentenceCuts(block.text);
    for (let ci = cuts.length - 1; ci >= 0; ci--) {
      const c = cuts[ci];
      const headText = block.text.slice(0, c.at) + c.closes;
      const tailText = c.opens + block.text.slice(c.at);
      if (!headText.trim() || !tailText.trim()) continue;
      const headLines = blockLineCount(headText, fontSize, textW);
      const tailLines = blockLineCount(tailText, fontSize, textW);
      if (headLines < 2 || tailLines < 2) continue;       // 孤行保护
      const need = gap + hOf(headText);
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, text: headText },
        tail: { ...block, id: `${block.id}b`, text: tailText },
      };
    }
    // 无标点长段按纯文本安全码点位置兜底（仅当不含 HTML 标签/实体，避免腰斩标记）
    if (!/[<&]/.test(block.text)) {
      const chars = Array.from(block.text);
      const totalLines = blockLineCount(block.text, fontSize, textW);
      if (totalLines >= 4) {
        const linePx = fontSize * lineH;
        const maxHeadLines = Math.floor((maxH - gap - padH) / linePx);
        if (maxHeadLines >= 2) {
          const targetW = Math.min(textW * maxHeadLines, textWidth(block.text, fontSize) * (maxHeadLines / totalLines));
          let accW = 0;
          let splitIdx = 0;
          for (let i = 0; i < chars.length; i++) {
            const w = charWidthCoarse(chars[i], fontSize);
            if (accW + w > targetW) break;
            accW += w;
            splitIdx = i + 1;
          }
          if (splitIdx > 0 && splitIdx < chars.length) {
            const headText = chars.slice(0, splitIdx).join('');
            const tailText = chars.slice(splitIdx).join('');
            if (blockLineCount(headText, fontSize, textW) >= 2 && blockLineCount(tailText, fontSize, textW) >= 2 && gap + hOf(headText) <= maxH) {
              return {
                head: { ...block, id: `${block.id}a`, text: headText },
                tail: { ...block, id: `${block.id}b`, text: tailText },
              };
            }
          }
        }
      }
    }
    return null;
  }

  if (block.type === 'list' && block.listTree && block.listTree.length >= 4) {
    const list = block.listTree;
    const heights = list.map((it) => listItemHeight(it, token));
    // 合法切点只有「父项的开头」：切在子项前面会让子项失去父项。
    // 而且两边各留至少两项，不许拆出孤零零一条。
    const cuts: number[] = [];
    for (let i = 2; i <= list.length - 2; i++) if (list[i].depth <= list[0].depth) cuts.push(i);
    // 从大往小试：先试「能装下的最多项」，装不下再退一项往下走
    for (const cut of cuts.slice().reverse()) {
      const need = gap + heights.slice(0, cut).reduce((a, b) => a + b, 0);
      if (need > maxH) continue;
      const headTree = list.slice(0, cut);
      const tailTree = list.slice(cut);
      const base = Math.min(...tailTree.map((t) => t.depth));
      // A1-2：有序列表续号按「顶层项数」递增，不是扁平索引 cut。
      // cut 含子项，用它当序号会让续页从错误数字起（如 4 项各带 2 子项，切在 5 处应为第 3 项却成了第 6）。
      const topDepth = Math.min(...headTree.map((t) => t.depth));
      const topCount = headTree.reduce((n, t) => n + (t.depth === topDepth ? 1 : 0), 0);
      return {
        head: { ...block, id: `${block.id}a`, listTree: headTree, items: headTree.map((t) => t.text) },
        tail: {
          ...block,
          id: `${block.id}b`,
          listTree: tailTree.map((t) => ({ ...t, depth: t.depth - base })),
          items: tailTree.map((t) => t.text),
          ...(block.ordered ? { listStart: (block.listStart ?? 1) + topCount } : {}),
        },
      };
    }
    return null;
  }

  // A3-1：超长代码块按「代码行」拆分，保留每行原样（含缩进），续页标记由渲染层显示。
  // 只在代码行数足够且两边各留至少 2 行时拆；拆不开则由 A1-3 明确拒绝。
  if (block.type === 'code' && block.text) {
    const small = typeSizes(token).code;
    // C5：按视觉行（pre-wrap 折行后的行）拆，长行也能切在视觉行边界
    const vis = codeVisualLines(block.text, small, cw - 72);
    if (vis.length >= 4) {
      const lineH = small * 1.6;
      // 续块会加"代码续"标记高度（与 estimateHeight 同源），拆页判断要预留，
      // 否则拆出的下一片带着标记就超高了。
      const contH = Math.round(small * 1.4 + 8);
      const headContH = block.codeContinued ? contH : 0;
      const pickCut = (requireNewline: boolean) => {
        for (let cut = vis.length - 2; cut >= 2; cut--) {
          const end = vis[cut - 1].end;
          if (requireNewline && block.text[end] !== '\n') continue;
          const headText = block.text.slice(0, end);
          let tailText = block.text.slice(end);
          if (tailText.startsWith('\n')) tailText = tailText.slice(1);
          if (!headText || !tailText) continue;
          const need = gap + cut * lineH + 72 + headContH;
          if (need > maxH) continue;
          return {
            head: { ...block, id: `${block.id}a`, text: headText },
            tail: { ...block, id: `${block.id}b`, text: tailText, codeContinued: true },
          };
        }
        return null;
      };
      return pickCut(true) ?? pickCut(false);
    }
    return null;
  }

  // 定义列表：按术语边界拆（切在定义中间会让"谁的定义"失去归属）
  if (block.type === 'deflist' && block.defList && block.defList.length >= 4) {
    const m = defMetrics(token);
    const defW = cw - m.indent;
    const hOf = (it: { term: string; def: string }, first: boolean) =>
      (first ? Math.max(1, wrapLines(it.term, m.termSize, cw)) * m.termSize * 1.5 + m.gap : m.gap)
      + Math.max(1, wrapLines(it.def, m.defSize, defW)) * m.defSize * m.lh;
    for (let cut = block.defList.length - 1; cut >= 2; cut--) {
      // C7：切点必须落在术语边界，且补上术语之间的 itemGap（与 estimateHeight 同源）
      if (block.defList[cut].term === block.defList[cut - 1].term) continue;
      let acc = 0;
      let terms = 0;
      for (let k = 0; k < cut; k++) {
        const newTerm = k === 0 || block.defList[k - 1].term !== block.defList[k].term;
        if (newTerm) terms++;
        acc += hOf(block.defList[k], newTerm);
      }
      const need = acc + m.itemGap * Math.max(0, terms - 1) + gap;
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, defList: block.defList.slice(0, cut) },
        tail: { ...block, id: `${block.id}b`, defList: block.defList.slice(cut) },
      };
    }
    return null;
  }

  // 文末注：按条拆，续页继续编号（编号就是标签本身，天然连续）
  if (block.type === 'footnotes' && block.footnotes && block.footnotes.length >= 4) {
    const m = defMetrics(token);
    const hOf = (n: { text: string }) => Math.max(1, wrapLines(n.text, m.noteSize, cw - m.indent)) * m.noteSize * 1.6 + m.noteGap;
    for (let cut = block.footnotes.length - 1; cut >= 2; cut--) {
      const need = m.noteTitleH + m.gap + block.footnotes.slice(0, cut).reduce((a, n) => a + hOf(n), 0) + gap;
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, footnotes: block.footnotes.slice(0, cut) },
        tail: { ...block, id: `${block.id}b`, footnotes: block.footnotes.slice(cut) },
      };
    }
    return null;
  }

  // 引用容器：多子块按子块边界拆；单子块超长时递归拆该子块并各自套回 blockquote
  if (block.type === 'quote' && block.children && block.children.length >= 1) {
    const inner = quoteInnerToken(token);
    if (block.children.length === 1) {
      const child = block.children[0];
      const childMax = Math.max(0, maxH - 32 - gap);
      const sub = splitBlock(child, inner, childMax, plugins);
      if (!sub) return null;
      return {
        head: { ...block, id: `${block.id}a`, children: [sub.head] },
        tail: { ...block, id: `${block.id}b`, children: [sub.tail] },
      };
    }
    const heights = block.children.map((c) => estimateHeight({ block: c, variant: decideVariant(c, plugins) }, inner, plugins));
    // 两边各留至少一块：拆出孤零零一行引用比整块换页更难看
    for (let cut = block.children.length - 1; cut >= 1; cut--) {
      const need = 32 + heights.slice(0, cut).reduce((a, b) => a + b, 0) + gap;
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, children: block.children.slice(0, cut) },
        tail: { ...block, id: `${block.id}b`, children: block.children.slice(cut) },
      };
    }
    return null;
  }

  // C10：表格 ≥2 行即可拆（表头 + 至少 1 行；续页重复表头）
  if (block.type === 'table' && block.table && block.table.rows.length >= 2) {
    const m = tableMetrics(token);
    // A1-1：拆页判断必须与估算/渲染用同一组列宽与表头字号，并对拆分后的 head 复核实际高度。
    const widths = tableColWidths(block.table.head, block.table.rows, cw, m.size);
    const rowH = (cells: string[], fontSize = m.size) =>
      Math.max(1, ...cells.map((c, k) => wrapLines(c, fontSize, Math.max(24, widths[k] - m.padX * 2)))) * fontSize * m.lh + m.padY * 2 + 1;
    const headH = rowH(block.table.head, m.headSize) + 2 + gap;
    const heights = block.table.rows.map((r) => rowH(r, m.size));
    for (let cut = block.table.rows.length - 1; cut >= 1; cut--) {
      const need = headH + heights.slice(0, cut).reduce((a, b) => a + b, 0);
      if (need > maxH) continue;
      const head: Block = { ...block, id: `${block.id}a`, table: { ...block.table, rows: block.table.rows.slice(0, cut) } };
      // 拆分后列宽会基于子表重新计算，复核一次 head 高度防止折行变高而溢出
      if (estimateHeight({ block: head, variant: 'table' }, token, plugins) > maxH) continue;
      return {
        head,
        // 续页必须重复表头：没有表头的半个表格，读者不知道每列是什么
        tail: { ...block, id: `${block.id}b`, table: { ...block.table, rows: block.table.rows.slice(cut) } },
      };
    }
    return null;
  }

  return null;
}

/**
 * 页眉/页脚占位：估算与渲染的唯一真源（v1.3 修正）。
 *
 * 以前这里是两个魔数：renderer 手算 chromeTop，layout 里写 `- 130`。
 * 结果是一页能装 1130px 内容，而实际安全高度有 1242px —— 整整少装四行，
 * 表现就是「第 2 页只有一句话」。估算偏保守不算错，但它必须**有出处**。
 */
export function footerMetrics(token: DesignToken) {
  const s = typeSizes(token).chrome;
  return {
    /** 页眉基线：安全区一半再上提 1px */
    chromeTop: Math.round(token.space.cardPadding / 2) - 1,
    /** 页脚底边距：比页眉再收 4px */
    footerBottom: Math.round(token.space.cardPadding / 2) - 5,
    /** 页脚自身高度：文字行高 + padding-top 16 + border 1 */
    height: Math.round(s * 1.5) + 17,
  };
}

/**
 * 一页内容能用的高度：画布 − 上安全区 − 页脚占位 − 24px 呼吸。
 * 渲染层的 .content min-height 也用这个数，保证"算多少就有多少可用"。
 */
export function contentUsableHeight(token: DesignToken): number {
  const f = footerMetrics(token);
  const footerTop = token.canvas.height - f.footerBottom - f.height;
  // C9：有上一章/下一章导航行时扣掉 .fm-nav 占位（与 renderer 的 navCSS 同源）
  const nav = hasChapterNav(token) ? Math.round(typeSizes(token).nav * 1.6) + 12 : 0;
  return Math.max(0, Math.round(footerTop - token.space.cardPadding - 24 - nav));
}

/** 是否渲染章节导航行（prev/next 非空即渲染；默认 undefined/'' 不占位） */
export function hasChapterNav(token: DesignToken): boolean {
  const p = token.chrome.prev;
  const n = token.chrome.next;
  return (p !== undefined && p !== '') || (n !== undefined && n !== '');
}

export function buildPlan(blocks: Block[], token: DesignToken, plugins: Plugin[] = []): LayoutPlan {
  const slots: LayoutSlot[] = blocks.map((block) => {
    const variant = decideVariant(block, plugins);
    const base = { block, variant };
    return { ...base, estimated: estimateHeight(base, token, plugins) };
  });

  // 分页可用高度：由页脚实际占位推出（见 contentUsableHeight），不再是一个拍出来的 130
  const usable = contentUsableHeight(token);
  const pages: LayoutSlot[][] = [];
  let page: LayoutSlot[] = [];
  let used = 0;

  for (let i = 0; i < slots.length; i++) {
    let slot = slots[i];

    // 分页符：唯一的作用是「从这里另起一页」。
    // 只允许提前换页，不允许把内容压进一页 —— 所以当前页有东西才结束它，
    // 连着写两个只换一次，写在文末也不会多出一张空白页。
    if (slot.block.type === 'page-break') {
      if (page.length) { pages.push(page); page = []; used = 0; }
      continue;
    }

    // 紧跟分页符的标题不需要"跟内容走"的预留：下一块本来就要换页
    const next = slots[i + 1] && slots[i + 1].block.type !== 'page-break' ? slots[i + 1] : undefined;
    // 标题不许落在页底：孤零零一行标题，翻页后才见到它的内容，是最典型的排版事故。
    // 上限取 0.6 页，避免下一块本身就占满一页时，把标题推到前一页造成更大的空洞。
    const reserve = next && (slot.variant === 'section' || slot.variant === 'subsection')
      ? Math.min(next.estimated, Math.round(usable * 0.6))
      : 0;

    // A1-3：单个块本身就超过整页可用高度时，换页也救不了它——会被页脚裁掉。
    // 反复拆到每片都 <= usable；拆不开就明确拒绝并给出诊断，绝不静默塞进一页。
    // 注意：这段只在 estimated > usable 时触发，现有所有文档的最大块都 < usable，默认路径字节不变。
    while (slot.estimated > usable) {
      const parts = splitBlock(slot.block, token, usable, plugins);
      const headH = parts ? estimateHeight({ block: parts.head, variant: slot.variant }, token, plugins) : Infinity;
      if (!parts || headH > usable) {
        throw new LayoutOverflowError({
          blockType: slot.block.type,
          variant: slot.variant,
          line: slot.block.src?.start,
          estimated: slot.estimated,
          usable,
          suggestion: overflowSuggestion(slot.block.type, slot.variant),
        });
      }
      // 当前页已有内容则先收尾；拆出的 head 接近满页，独占一页
      if (page.length) { pages.push(page); page = []; used = 0; }
      page.push({ block: parts.head, variant: slot.variant, estimated: headH });
      pages.push(page);
      page = [];
      used = 0;
      slot = { block: parts.tail, variant: slot.variant, estimated: estimateHeight({ block: parts.tail, variant: slot.variant }, token, plugins) };
    }

    // 放不下时先试拆：列表/表格可以按项跨页，比整块换页留下半页空白体面得多
    while (page.length && used + slot.estimated + reserve > usable) {
      const room = usable - used - reserve;
      const parts = room > usable * 0.28 ? splitBlock(slot.block, token, room, plugins) : null;
      if (parts) {
        const headSlot: LayoutSlot = { block: parts.head, variant: slot.variant, estimated: estimateHeight({ block: parts.head, variant: slot.variant }, token, plugins) };
        page.push(headSlot);
        pages.push(page);
        page = [];
        used = 0;
        slot = { block: parts.tail, variant: slot.variant, estimated: estimateHeight({ block: parts.tail, variant: slot.variant }, token, plugins) };
        // 续块不再享受标题预留（它前面没有标题了）
        break;
      }
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(slot);
    used += slot.estimated;
  }
  if (page.length) pages.push(page);
  // 保证至少一页
  if (!pages.length) pages.push([]);

  // C4：排版可观测性提示（复用 LayoutPlan，不另起通道；不写入产出 HTML）
  const warnings: NonNullable<LayoutPlan['warnings']> = [];
  const pageCw = token.canvas.width - token.space.cardPadding * 2;
  pages.forEach((pg, p) => {
    const usedH = pg.reduce((s, x) => s + x.estimated, 0);
    if (usedH / usable > 0.94) {
      warnings.push({ page: p + 1, kind: 'tight-fit', message: '页面紧贴页脚 · 建议拆页' });
    }
    for (const sl of pg) {
      if (sl.block.type === 'table' && sl.block.table) {
        const diag = wideTableDiagnosis(sl.block.table, token);
        if (diag.tooWide) {
          warnings.push({ page: p + 1, kind: 'wide-table', message: diag.suggestion });
          break;
        }
      }
    }
  });

  return {
    theme: token.id,
    slots,
    pages,
    constraints: ['no-overflow', 'baseline-grid', 'widow-orphan', 'keep-together'],
    warnings,
  };
}
