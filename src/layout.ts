// ③+④ 设计层 + 排版引擎：版式决策、高度估算、分页
import { Block, DesignToken, LayoutPlan, LayoutSlot } from './types';
import { Plugin, applyVariantPlugins } from './plugin';
import { chartHeight } from './chart/render';

export function decideVariant(block: Block, plugins: Plugin[] = []): string {
  const a = block.annotate;
  let variant: string;
  if (!a) variant = 'prose';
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

// 确定性高度估算：基于字符数与字阶，无随机、无测量波动
export function estimateHeight(slot: Omit<LayoutSlot, 'estimated'>, token: DesignToken): number {
  const { block, variant } = slot;
  const [small, , body, heading, title] = token.type.scale;
  const pad = token.space.cardPadding;
  // 图表块：与渲染共用同一高度公式，保证估算=实绘
  if (variant.startsWith('chart-') && block.chart) {
    return chartHeight(block.chart, token) + pad * 0.5;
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

  for (const slot of slots) {
    if (page.length && used + slot.estimated > usable) {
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
