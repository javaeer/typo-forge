// ③+④ 设计层 + 排版引擎：版式决策、高度估算、分页
import { Block, DesignToken, LayoutPlan, LayoutSlot } from './types';
import { Plugin, applyVariantPlugins } from './plugin';
import { chartHeight } from './chart/render';

export function decideVariant(block: Block, plugins: Plugin[] = []): string {
  const a = block.annotate;
  let variant: string;
  // 图片 / 图表的版式由自身结构决定，不依赖语义标注（没标注也绝不能退化成正文）
  if (block.type === 'image') variant = 'image';
  else if (block.type === 'chart' && block.chart) variant = 'chart-' + block.chart.type;
  else if (!a) variant = 'prose';
  else {
    switch (block.type) {
      case 'heading': variant = block.level === 1 ? 'cover' : 'section'; break;
      case 'list': variant = a.intent === 'sequence' ? 'numbered-list' : 'bullet-list'; break;
      case 'quote': variant = 'pull-quote'; break;
      case 'code': variant = 'code-block'; break;
      case 'chart': variant = 'chart-' + (block.chart?.type || 'bar'); break;
      case 'divider': variant = 'divider'; break;
      case 'paragraph': variant = a.intent === 'evidence' ? 'callout' : 'prose'; break;
      default: variant = 'prose';
    }
  }
  return applyVariantPlugins(block, variant, plugins);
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

// 确定性高度估算：基于字符数与字阶，无随机、无测量波动
export function estimateHeight(slot: Omit<LayoutSlot, 'estimated'>, token: DesignToken): number {
  const { block, variant } = slot;
  const [small, , body, heading, title] = token.type.scale;
  const pad = token.space.cardPadding;
  // 图表块：与渲染共用同一高度公式，保证估算=实绘
  if (variant.startsWith('chart-') && block.chart) {
    return chartHeight(block.chart, token) + pad * 0.5;
  }
  // 图片块：同样与渲染共用 imageBox()，估算偏差为 0
  if (variant === 'image' && block.image) {
    const box = imageBox(block.image, token);
    const cap = block.text ? body * token.type.lineHeight + 10 : 0;
    return box.height + cap + pad * 0.5;
  }
  switch (variant) {
    case 'cover':
      return 420;
    case 'section':
      return 150;
    case 'numbered-list':
    case 'bullet-list':
      return (block.items?.length || 1) * (body * token.type.lineHeight + 14) + pad;
    case 'pull-quote':
      return Math.max(180, (block.text.length / 22) * body * token.type.lineHeight + pad);
    case 'code-block': {
      const lines = block.text.split('\n').length;
      return lines * small * 1.55 + pad * 1.5;
    }
    case 'divider':
      return 80;
    case 'callout':
      return Math.max(160, (block.text.length / 24) * body * token.type.lineHeight + pad);
    default: {
      const charsPerLine = Math.floor((token.canvas.width - pad * 2) / body);
      const lines = Math.max(1, Math.ceil(block.text.replace(/<[^>]+>/g, '').length / charsPerLine));
      return lines * body * token.type.lineHeight + pad;
    }
  }
}

export function buildPlan(blocks: Block[], token: DesignToken, plugins: Plugin[] = []): LayoutPlan {
  const slots: LayoutSlot[] = blocks.map((block) => {
    const variant = decideVariant(block, plugins);
    const base = { block, variant };
    return { ...base, estimated: estimateHeight(base, token) };
  });

  // 分页：可用高度 = 画布高 - 上下安全区 - 页眉页脚
  const usable = token.canvas.height - token.space.cardPadding * 2 - 150;
  const pages: LayoutSlot[][] = [];
  let page: LayoutSlot[] = [];
  let used = 0;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const next = slots[i + 1];
    // 标题不能跟它的图表/图片分家：图最丑的错法，就是翻页后只剩一张没有标题的图。
    // 只在「本节标题 + 紧跟图表/图片」这一种组合上预留高度，保证默认纯文文档分页不变。
    const reserve = next && slot.variant === 'section' && (next.variant === 'image' || next.variant.startsWith('chart-'))
      ? next.estimated
      : 0;
    // 封面写死 420，实际渲染只有 kicker + 标题 + 装饰（约 330）。这 90px 的保守误差，
    // 会让「标题 + 封面图」这种最常见的组合白白换页、留下一整页空白。
    // 只在这一种组合上按实际高度计，纯文文档的分页与字节一律不受影响。
    const eff = slot.variant === 'cover' && next && next.variant === 'image'
      ? Math.min(slot.estimated, 330)
      : slot.estimated;
    if (page.length && used + eff + reserve > usable) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(slot);
    used += slot.variant === 'cover' ? eff : slot.estimated;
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
