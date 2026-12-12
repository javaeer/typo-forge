// 版式配方派生（施工图 §4.1 / §3.1）—— 纯函数、零 IO、确定性
// 5 个版式原型 × 5 个密度档，全部可计算、可组合、可复现。
import { LayoutRecipe, Archetype, Density } from '../types';

// 版式原型表：每个原型定义"骨架"——栅格、装饰语言、字阶比率、页眉页脚布局
export const ARCHETYPES: Record<Archetype, Omit<LayoutRecipe, 'density'>> = {
  editorial: {
    archetype: 'editorial',
    grid: { columns: 1, gutter: 0, align: 'start' },
    ornament: { headingRule: 'left-bar', ruleWeight: 8, coverMark: 'solid-bar', listMarker: 'leading-zero', corner: 'rounded' },
    typeRatio: 1.25,
    chromeLayout: 'top-bottom',
  },
  swiss: {
    archetype: 'swiss',
    grid: { columns: 12, gutter: 2, align: 'start' },
    ornament: { headingRule: 'overline', ruleWeight: 4, coverMark: 'number', listMarker: 'dash', corner: 'square' },
    typeRatio: 1.20,
    chromeLayout: 'top-bottom',
  },
  minimal: {
    archetype: 'minimal',
    grid: { columns: 1, gutter: 0, align: 'start' },
    ornament: { headingRule: 'none', ruleWeight: 0, coverMark: 'dot', listMarker: 'bullet', corner: 'rounded' },
    typeRatio: 1.333,
    chromeLayout: 'none',
  },
  bold: {
    archetype: 'bold',
    grid: { columns: 1, gutter: 0, align: 'justify' },
    ornament: { headingRule: 'underline', ruleWeight: 12, coverMark: 'solid-bar', listMarker: 'bracket', corner: 'square' },
    typeRatio: 1.30,
    chromeLayout: 'top-bottom',
  },
  brutalist: {
    archetype: 'brutalist',
    grid: { columns: 6, gutter: 1, align: 'start' },
    ornament: { headingRule: 'left-bar', ruleWeight: 16, coverMark: 'number', listMarker: 'bracket', corner: 'cut' },
    typeRatio: 1.20,
    chromeLayout: 'sidebar',
  },
};

// 密度档：控制行高倍率、段距倍率、字阶基准缩放
// 关键：normal 的倍率全为 1，保证缺省路径与 v0.4 视觉等价
export interface DensitySpec {
  lineHeightMul: number;
  slotGapMul: number;
  scaleMul: number;
  cardPaddingMul: number;
}

export const DENSITY: Record<Density, DensitySpec> = {
  compact:  { lineHeightMul: 0.85, slotGapMul: 0.7, scaleMul: 0.92, cardPaddingMul: 0.85 },
  normal:   { lineHeightMul: 1.00, slotGapMul: 1.0, scaleMul: 1.00, cardPaddingMul: 1.00 },
  relaxed:  { lineHeightMul: 1.15, slotGapMul: 1.35, scaleMul: 1.04, cardPaddingMul: 1.10 },
  spacious: { lineHeightMul: 1.30, slotGapMul: 1.7, scaleMul: 1.08, cardPaddingMul: 1.20 },
  airy:     { lineHeightMul: 1.45, slotGapMul: 2.1, scaleMul: 1.12, cardPaddingMul: 1.30 },
};

export const ARCHETYPE_IDS = Object.keys(ARCHETYPES) as Archetype[];
export const DENSITY_IDS = Object.keys(DENSITY) as Density[];

// 供工厂使用的密度倍率（单一数据源：直接映射，不再复制常量）
export function densityMultiplier(d: Density): DensitySpec {
  return DENSITY[d] || DENSITY.normal;
}

// 派生完整配方：原型骨架 + 密度档
export function deriveRecipe(archetype: Archetype, density: Density): LayoutRecipe {
  const base = ARCHETYPES[archetype];
  if (!base) throw new Error(`未知版式原型：${archetype}`);
  if (!(density in DENSITY)) throw new Error(`未知密度档：${density}`);
  return { ...base, density, grid: { ...base.grid }, ornament: { ...base.ornament } };
}

// 默认配方：editorial + normal —— 与 v0.4 视觉等价，保证老主题零改动
export function defaultRecipe(): LayoutRecipe {
  return deriveRecipe('editorial', 'normal');
}

// 校验配方合法性（施工图不变量）
export function validateRecipe(r: LayoutRecipe): string[] {
  const errs: string[] = [];
  if (!(r.archetype in ARCHETYPES)) errs.push(`未知 archetype：${r.archetype}`);
  if (!(r.density in DENSITY)) errs.push(`未知 density：${r.density}`);
  if (r.typeRatio < 1.15 || r.typeRatio > 1.5) errs.push(`typeRatio 越界：${r.typeRatio}`);
  if (r.grid.columns < 1) errs.push('grid.columns 必须 ≥ 1');
  if (r.ornament.ruleWeight < 0) errs.push('ruleWeight 不能为负');
  return errs;
}
