// ② 理解层：规则标注语义（零 AI、零模型）
import { Block, Annotation, Intent } from './types';
import { Plugin, applyAnnotatePlugins } from './plugin';

const CJK = /[\u4e00-\u9fff]/g;

function cjkRatio(text: string): number {
  const plain = text.replace(/<[^>]+>/g, '');
  if (!plain.length) return 0;
  return (plain.match(CJK) || []).length / plain.length;
}

function hasNumber(text: string): boolean {
  return /\d/.test(text.replace(/<[^>]+>/g, ''));
}

export function annotate(block: Block, plugins: Plugin[] = []): Annotation {
  const features: string[] = [];
  const text = block.text || (block.items || []).join(' ');
  if (cjkRatio(text) > 0.5) features.push('cjk-heavy');
  if (hasNumber(text)) features.push('has-number');
  if (block.type === 'code') features.push('has-code');
  if ((block.items || []).length > 3) features.push('dense');

  // 图表块：独立语义，不套用文本规则（施工图 §2 理解层）
  if (block.type === 'chart' && block.chart) {
    features.push('has-chart', 'chart-' + block.chart.type);
    const intent: Intent = block.chart.type === 'timeline' ? 'sequence' : 'compare';
    const density = Math.min(1, block.chart.categories.length / 40);
    return applyAnnotatePlugins(block, { intent, density, depth: 0, features }, plugins);
  }

  // 表格块：结构即语义（对比/速查），不靠文本猜测
  if (block.type === 'table' && block.table) {
    features.push('has-table');
    // 数值占比越高，越像「数据表」而不是「文字表」
    const cells = block.table.rows.flat();
    const numRatio = cells.length ? cells.filter((c) => /\d/.test(c)).length / cells.length : 0;
    if (numRatio > 0.5) features.push('numeric-table');
    const intent: Intent = numRatio > 0.5 ? 'compare' : 'define';
    return applyAnnotatePlugins(block, {
      intent,
      density: Math.min(1, block.table.rows.length / 12),
      depth: 0,
      features,
    }, plugins);
  }

  // 指令块：语义由指令类型直接给出，不靠文本猜测
  if (block.type === 'directive' && block.directive) {
    const kind = block.directive.kind;
    features.push('has-directive', 'directive-' + kind);
    const intent: Intent = kind === 'steps' ? 'sequence' : kind === 'stat' ? 'evidence' : 'define';
    const len = block.text.length + block.directive.items.join('').length;
    return applyAnnotatePlugins(block, { intent, density: Math.min(1, len / 260), depth: 0, features }, plugins);
  }

  let intent: Intent;
  if (block.type === 'heading') intent = 'define';
  else if (block.type === 'quote' || block.type === 'code') intent = 'evidence';
  else if (block.type === 'list' && block.ordered) intent = 'sequence';
  else if (block.type === 'list' && hasNumber(text)) intent = 'compare';
  else intent = 'narrate';

  const len = text.length + (block.items || []).join('').length;
  const density = Math.min(1, len / 260);
  return applyAnnotatePlugins(block, { intent, density, depth: block.level || 0, features }, plugins);
}

export function annotateAll(blocks: Block[], plugins: Plugin[] = []): Block[] {
  // 引用内的子块也要标注：不标注的块 decideVariant 一律退化成 prose，
  // 于是"引用里的列表"会渲染成一段带减号的正文、嵌套引用会丢掉左边条（v1.2 实测踩到）
  return blocks.map((b) => ({
    ...b,
    annotate: annotate(b, plugins),
    ...(b.children?.length ? { children: annotateAll(b.children, plugins) } : {}),
  }));
}
