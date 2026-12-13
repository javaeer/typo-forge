// ③+④ 设计层 + 排版引擎：版式决策、高度估算、分页
import { Block, DesignToken, LayoutPlan, LayoutSlot, StatParts, ListItem } from './types';
import { Plugin, applyVariantPlugins } from './plugin';
import { chartHeight } from './chart/render';

const DIRECTIVE_VARIANT = { stat: 'stat', quote: 'quote-hero', steps: 'steps' } as const;

export function decideVariant(block: Block, plugins: Plugin[] = []): string {
  const a = block.annotate;
  let variant: string;
  // 图片 / 图表 / 表格 / 指令的版式由自身结构决定，不依赖语义标注（没标注也绝不能退化成正文）
  if (block.type === 'image') variant = 'image';
  else if (block.type === 'table' && block.table) variant = 'table';
  else if (block.type === 'chart' && block.chart) variant = 'chart-' + block.chart.type;
  else if (block.type === 'directive' && block.directive) variant = DIRECTIVE_VARIANT[block.directive.kind];
  // 引用内含块级元素（表格/列表/代码/嵌套引用）：走容器版式，内部逐块渲染（§23）
  else if (block.type === 'quote' && block.children?.length) variant = 'quote-nest';
  else if (!a) variant = 'prose';
  else {
    switch (block.type) {
      case 'heading': variant = block.level === 1 ? 'cover' : 'section'; break;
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
  const [small, , body, , , title] = token.type.scale;
  return {
    numSize: Math.round(title * 1.35), unitSize: Math.round(title * 0.55),
    labelSize: body, noteSize: small,
    padTop: 20, gapTop: 20, gapNote: 10,
    numLH: 1.05, labelLH: 1.55, noteLH: 1.6,
  };
}

export function quoteMetrics(token: DesignToken) {
  const [small, , body] = token.type.scale;
  return {
    size: Math.round(body * 1.55), lh: 1.5,
    citeSize: body, citeGap: 28, smallSize: small, padTop: 8,
  };
}

export function stepsMetrics(token: DesignToken) {
  const [small, , body] = token.type.scale;
  return {
    size: body, lh: token.type.lineHeight,
    marker: 36, markerSize: small, gap: 26, titleGap: 20, titleSize: Math.round(body * 0.8),
  };
}

// 表格度量：估算与实绘的唯一真源（renderer 按此写 CSS，这里按此累加高度）
export function tableMetrics(token: DesignToken) {
  const [small, , body] = token.type.scale;
  return {
    size: Math.round(body * 0.86),      // 表格字号比正文略小：表格本来就密
    headSize: Math.round(small * 1.05),
    padX: 14, padY: 12, lh: 1.5,
    borderW: 1,
  };
}

// 列表缩进：估算与实绘同源（渲染层每层缩进 40px，估算按同一数字折行）
export const LIST_INDENT = 40;

// 估算用：把带标签的 IR 文本折成行数
//
// 按**像素宽度**算，不按字符数：一个汉字占一个字号的宽，一个拉丁字母约占 0.55 个。
// 用字符数算会让「Setext 标题」这种混排文本被当成 9 个汉字宽，白白多算一行 ——
// 每块多算一行，一页就少装一块，最后就是满屏半空的卡片。
const CJK_CH = /[\u2e80-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/;

export function textWidth(text: string, size: number): number {
  const plain = text.replace(/<[^>]+>/g, '');
  let w = 0;
  for (const ch of plain) w += CJK_CH.test(ch) ? size : size * 0.55;
  return w;
}

export function wrapLines(text: string, size: number, contentW: number): number {
  return Math.max(1, Math.ceil(textWidth(text, size) / Math.max(1, contentW)));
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
 * 引用内部的 token：可用宽度收窄 44px（border-left 8 + padding-left 36）。
 * 估算与渲染都从这里取，改一处两处一起变。
 */
export function quoteInnerToken(token: DesignToken): DesignToken {
  return { ...token, canvas: { ...token.canvas, width: token.canvas.width - 44 } };
}

/** 块与块之间的固定间距（与 .slot 的 margin-bottom 同源） */
export function slotGap(token: DesignToken): number {
  return Math.round(token.space.unit * 3.5);
}

/**
 * 确定性高度估算：基于字符数与字阶，无随机、无测量波动。
 *
 * v1.0 修正的重点在这里：以前每个分支都在末尾 `+ pad`，而 pad 是 cardPadding（90px）——
 * 那是**画布内边距**，不是块高。结果每个块白送 90px，一屏两次误判就挤掉一整页，
 * 「页面空一半」的真凶就是它。现在各分支只算块自身高度，末尾统一加 slotGap（28px）。
 */
export function estimateHeight(slot: Omit<LayoutSlot, 'estimated'>, token: DesignToken): number {
  const { block, variant } = slot;
  const [small, , body, heading, title] = token.type.scale;
  const pad = token.space.cardPadding;
  const cw = token.canvas.width - pad * 2;
  const gap = slotGap(token);
  const lines = (t: string, size: number) => wrapLines(t, size, cw);

  // 图表块：与渲染共用同一高度公式，保证估算=实绘
  if (variant.startsWith('chart-') && block.chart) {
    return chartHeight(block.chart, token) + gap;
  }
  // 图片块：同样与渲染共用 imageBox()，估算偏差为 0
  if (variant === 'image' && block.image) {
    const box = imageBox(block.image, token);
    const cap = block.text ? small * 1.6 + 16 : 0;
    return box.height + cap + gap;
  }
  // 指令块：三处高度全部由 metrics 推出，改字号只改一处
  if (variant === 'stat' && block.directive) {
    const m = statMetrics(token);
    const d = block.directive;
    return m.padTop + m.numSize * m.numLH + m.gapTop
      + lines(d.label, m.labelSize) * m.labelSize * m.labelLH
      + (d.note ? m.gapNote + m.noteSize * m.noteLH : 0)
      + gap;
  }
  if (variant === 'quote-hero' && block.directive) {
    const m = quoteMetrics(token);
    const n = block.text.split('\n').reduce((s2, l) => s2 + lines(l, m.size), 0);
    return m.padTop + Math.max(1, n) * m.size * m.lh
      + (block.directive.value ? m.citeGap + m.citeSize * 1.5 : 0)
      + gap;
  }
  if (variant === 'steps' && block.directive) {
    const m = stepsMetrics(token);
    const innerW = cw - m.marker - 20;
    const d = block.directive;
    const head = d.value ? m.titleSize * 1.5 + m.titleGap : 0;
    const items = d.items.reduce((s2, it, idx) => {
      const h = Math.max(m.marker, wrapLines(it, m.size, innerW) * m.size * m.lh);
      return s2 + h + (idx < d.items.length - 1 ? m.gap : 0);
    }, 0);
    return head + items + gap;
  }
  switch (variant) {
    case 'cover': {
      // kicker（正文长 + 28 下边距）+ 标题 + 装饰块（上边距 48 + 6 高）
      const kicker = body * 1.4 + 28;
      const rule = 48 + 6;
      return kicker + lines(block.text, title) * title * 1.35 + rule + gap;
    }
    case 'section':
      // h2 行高 1.4，无内外边距（装饰线用 border-left，不占高度）
      return lines(block.text, heading) * heading * 1.4 + gap;
    case 'table': {
      // 表格高度：表头 + 各行；每行按「该行最挤的格子折成几行」算
      if (!block.table) return 120;
      const m = tableMetrics(token);
      const cols = Math.max(1, block.table.head.length);
      const cellW = Math.max(40, cw / cols) - m.padX * 2;
      const rowH = (cells: string[]) => {
        const n = cells.reduce((mx, c) => Math.max(mx, wrapLines(c, m.size, cellW)), 1);
        return n * m.size * m.lh + m.padY * 2;
      };
      const head = rowH(block.table.head) + 2;                          // 表头下 2px 强调线
      const rest = block.table.rows.reduce((s2, r) => s2 + rowH(r) + 1, 0); // 每行一条 1px 分隔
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
      return (block.items?.length || 1) * (body * token.type.lineHeight + 18) + gap;
    }
    case 'quote-nest': {
      // 引用容器：左边条 8px + 左内边距 36px = 吃掉 44px 可用宽度，
      // 内部块按收窄后的宽度重新折行，否则估算与实际差一大截（坑 23-c）
      const inner = quoteInnerToken(token);
      const kids = block.children || [];
      const innerH = kids.reduce(
        (s2, c) => s2 + estimateHeight({ block: c, variant: decideVariant(c) }, inner), 0);
      return 32 + innerH + gap;   // 32 = blockquote 上下各 16 内边距
    }
    case 'pull-quote': {
      // blockquote：字号 body+2、行高 1.9、上下各 16 padding
      const n = block.text.split('\n').reduce((s2, l) => s2 + wrapLines(l, body + 2, cw - 36), 0);
      return Math.max(1, n) * (body + 2) * 1.9 + 32 + gap;
    }
    case 'code-block': {
      // pre：上下各 36 内边距，标签字号 × 1.6 行高
      const n = block.text.split('\n').length;
      return n * small * 1.6 + 72 + gap;
    }
    case 'divider':
      // 一条 2px 线 + 上下各 24 外边距
      return 2 + 48 + gap;
    case 'callout': {
      // 32 内边距 ×2 + 6 顶部强调线
      const n = lines(block.text, body);
      return n * body * token.type.lineHeight + 64 + 6 + gap;
    }
    default: {
      // 正文：行数按像素宽折，只用行数 × 行高，不再预扣任何画布内边距
      return Math.max(1, Math.ceil(textWidth(block.text, body) / cw)) * body * token.type.lineHeight + gap;
    }
  }
}

/** 单项列表高度（估算与跨页拆分共用同一把尺） */
export function listItemHeight(it: ListItem, token: DesignToken): number {
  const [, , body] = token.type.scale;
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const w = cw - LIST_INDENT * it.depth - 64;
  const size = it.depth > 0 ? body * 0.94 : body;
  return Math.max(1, wrapLines(it.text, size, w)) * size * token.type.lineHeight + 18;
}

/**
 * 把一个块拆成「这页放得下的」和「剩下的」。
 *
 * 为什么必须能做这件事：列表和表格是长文档里最大的块，整块不可拆时，
 * 放不下就整块换页 —— 上一页底部会留下四五百像素的空白。
 * 只拆 list / table，且要求「每边至少两项（行）」，宁可不拆也不拆出碎片。
 */
export function splitBlock(block: Block, token: DesignToken, maxH: number): { head: Block; tail: Block } | null {
  const gap = slotGap(token);
  const cw = token.canvas.width - token.space.cardPadding * 2;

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
      return {
        head: { ...block, id: `${block.id}a`, listTree: headTree, items: headTree.map((t) => t.text) },
        tail: {
          ...block,
          id: `${block.id}b`,
          listTree: tailTree.map((t) => ({ ...t, depth: t.depth - base })),
          items: tailTree.map((t) => t.text),
          listStart: (block.listStart ?? 1) + cut,
        },
      };
    }
    return null;
  }

  // 引用容器：按子块边界拆（切点落在块之间，续页重复左边条但不重复内容）
  if (block.type === 'quote' && block.children && block.children.length >= 3) {
    const inner = quoteInnerToken(token);
    const heights = block.children.map((c) => estimateHeight({ block: c, variant: decideVariant(c) }, inner));
    // 两边各留至少一块：拆出孤零零一行引用比整块换页更难看
    for (let cut = block.children.length - 1; cut >= 2; cut--) {
      const need = 32 + heights.slice(0, cut).reduce((a, b) => a + b, 0) + gap;
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, children: block.children.slice(0, cut) },
        tail: { ...block, id: `${block.id}b`, children: block.children.slice(cut) },
      };
    }
    return null;
  }

  if (block.type === 'table' && block.table && block.table.rows.length >= 4) {
    const m = tableMetrics(token);
    const cols = Math.max(1, block.table.head.length);
    const cellW = Math.max(40, cw / cols) - m.padX * 2;
    const rowH = (cells: string[]) =>
      Math.max(1, ...cells.map((c) => wrapLines(c, m.size, cellW))) * m.size * m.lh + m.padY * 2 + 1;
    const headH = rowH(block.table.head) + 2 + gap;
    const heights = block.table.rows.map(rowH);
    for (let cut = block.table.rows.length - 2; cut >= 2; cut--) {
      const need = headH + heights.slice(0, cut).reduce((a, b) => a + b, 0);
      if (need > maxH) continue;
      return {
        head: { ...block, id: `${block.id}a`, table: { ...block.table, rows: block.table.rows.slice(0, cut) } },
        // 续页必须重复表头：没有表头的半个表格，读者不知道每列是什么
        tail: { ...block, id: `${block.id}b`, table: { ...block.table, rows: block.table.rows.slice(cut) } },
      };
    }
    return null;
  }

  return null;
}

export function buildPlan(blocks: Block[], token: DesignToken, plugins: Plugin[] = []): LayoutPlan {
  const slots: LayoutSlot[] = blocks.map((block) => {
    const variant = decideVariant(block, plugins);
    const base = { block, variant };
    return { ...base, estimated: estimateHeight(base, token) };
  });

  // 分页可用高度 = 画布高 - 上下安全区 - 页脚区 - 40 余量。
  // 对齐 .content 的 min-height（canvas - 2*padding - 90），再留一点不压到页脚。
  const usable = token.canvas.height - token.space.cardPadding * 2 - 130;
  const pages: LayoutSlot[][] = [];
  let page: LayoutSlot[] = [];
  let used = 0;

  for (let i = 0; i < slots.length; i++) {
    let slot = slots[i];
    const next = slots[i + 1];
    // 标题不许落在页底：孤零零一行标题，翻页后才见到它的内容，是最典型的排版事故。
    // 上限取 0.6 页，避免下一块本身就占满一页时，把标题推到前一页造成更大的空洞。
    const reserve = next && slot.variant === 'section'
      ? Math.min(next.estimated, Math.round(usable * 0.6))
      : 0;

    // 放不下时先试拆：列表/表格可以按项跨页，比整块换页留下半页空白体面得多
    while (page.length && used + slot.estimated + reserve > usable) {
      const room = usable - used - reserve;
      const parts = room > usable * 0.28 ? splitBlock(slot.block, token, room) : null;
      if (parts) {
        const headSlot: LayoutSlot = { block: parts.head, variant: slot.variant, estimated: estimateHeight({ block: parts.head, variant: slot.variant }, token) };
        page.push(headSlot);
        pages.push(page);
        page = [];
        used = 0;
        slot = { block: parts.tail, variant: slot.variant, estimated: estimateHeight({ block: parts.tail, variant: slot.variant }, token) };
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

  return {
    theme: token.id,
    slots,
    pages,
    constraints: ['no-overflow', 'baseline-grid', 'widow-orphan', 'keep-together'],
  };
}
