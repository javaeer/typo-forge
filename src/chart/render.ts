// 确定性 SVG 直出（施工图 §6.6）——引擎心脏
// 铁律：属性顺序写死、浮点统一格式化、无时间戳、无随机、无枚举顺序依赖。
import { DesignToken } from '../types';
import { ChartSpec } from './types';
import { palette } from './palette';
import { niceTicks, domainOf, linearY, bandCenters, fmtNum, NiceScale } from './scale';
import { placeLabels, ellipsize, textWidth } from './label';
import { drawShapes, ChartCtx, PlotBox, f, textEl, escapeXml } from './shapes';

function gridAndAxes(spec: ChartSpec, scale: NiceScale, plot: PlotBox, token: DesignToken, pad: number): string {
  const fs = token.type.scale[0];
  // 单位只在标题标注一次，避免每个刻度都带"万"导致标签过长重叠
  const parts: string[] = [];
  // y 轴网格 + 刻度（密集时按步长抽稀，首尾必留，避免文字重叠）
  const tickStep = scale.ticks.length > 1
    ? Math.max(1, Math.ceil((scale.ticks.length * fs * 1.3) / Math.max(1, plot.h)))
    : 1;
  const last = scale.ticks.length - 1;
  scale.ticks.forEach((t, i) => {
    const showLabel = i % tickStep === 0 || i === last;
    const y = linearY(t, scale.lo, scale.hi, plot.y, plot.h);
    parts.push(`<line x1="${f(plot.x)}" y1="${f(y)}" x2="${f(plot.x + plot.w)}" y2="${f(y)}" stroke="${token.color.border}" stroke-width="${showLabel ? 1 : 0.5}"/>`);
    if (showLabel) {
      parts.push(textEl(plot.x - 8, y + fs * 0.35, fmtNum(t), token.color.muted, fs, 'end'));
    }
  });
  // x 轴类别标签（带避让）
  const n = spec.categories.length;
  const xs = bandCenters(n, plot.x, plot.w);
  const bandW = plot.w / Math.max(1, n);
  const labels = placeLabels(spec.categories, fs * 2.4, fs * 1.3);
  labels.forEach((label, i) => {
    if (label.visible) {
      parts.push(textEl(xs[i], plot.y + plot.h + fs * 1.5, ellipsize(label.text, bandW * 0.92, fs), token.color.muted, fs, 'middle'));
    }
  });
  return parts.join('');
}

/** 图例单项宽度（估算与实绘同源） */
function legendItemW(name: string, fs: number): number {
  return Math.min(240, textWidth(name, fs) + fs + 24);
}

/**
 * A1-7：图例行数估算——按可用宽度贪心换行，与 legend() 用同一套宽度。
 * chartHeight 用它预留高度，估算与实绘同源。
 */
export function countLegendRows(spec: ChartSpec, token: DesignToken, plotW: number): number {
  if (spec.series.length <= 1) return 0;
  const fs = token.type.scale[0];
  let x = 0;
  let rows = 1;
  for (const s of spec.series) {
    const w = legendItemW(s.name, fs);
    if (x > 0 && x + w > plotW) { x = 0; rows++; }
    x += w;
  }
  return rows;
}

/**
 * A1-7：图例必须覆盖每个系列——超宽时换行，绝不 break 丢系列。
 * 这是内容正确性（系列消失=数据丢失），不是视觉偏好。
 * 多行时整体上移，底部仍对齐 bottomY，保证落在画布内。
 * 默认单行时输出与旧版逐字节一致。
 */
function legend(spec: ChartSpec, colors: string[], plot: PlotBox, token: DesignToken, bottomY: number): string {
  const fs = token.type.scale[0];
  const parts: string[] = [];
  const rowH = fs * 1.8;
  const rows = countLegendRows(spec, token, plot.w);
  let x = plot.x;
  let y = bottomY - (rows - 1) * rowH;
  for (let i = 0; i < spec.series.length; i++) {
    const name = spec.series[i].name;
    const w = legendItemW(name, fs);
    if (x > plot.x && x + w > plot.x + plot.w) { x = plot.x; y += rowH; }
    parts.push(`<rect x="${f(x)}" y="${f(y - fs * 0.8)}" width="${f(fs)}" height="${f(fs * 0.6)}" fill="${colors[i]}"/>`);
    // 默认短名走 textEl，输出与旧版逐字节一致；只有超长需省略时才手写并挂 <title> 保全长（A1-7）
    if (w >= 240) {
      parts.push(`<text x="${f(x + fs + 8)}" y="${f(y)}" fill="${token.color.fg}" font-size="${f(fs)}" font-weight="400" text-anchor="start" font-family="Noto Sans CJK SC, sans-serif"><title>${escapeXml(name)}</title>${escapeXml(ellipsize(name, 240 - fs - 24, fs))}</text>`);
    } else {
      parts.push(textEl(x + fs + 8, y, name, token.color.fg, fs));
    }
    x += w;
  }
  return parts.join('');
}

const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
function safeSeriesColor(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const c = raw.trim();
  return SAFE_COLOR_RE.test(c) ? c : fallback;
}

function domainFor(spec: ChartSpec): NiceScale {
  if (spec.type === 'pie' || spec.type === 'timeline') {
    return { ticks: [], lo: 0, hi: 1, step: 1 };
  }
  const { min, max } = domainOf(spec.values);
  let lo: number;
  let hi: number;
  if (spec.type === 'stacked-bar') {
    lo = Math.min(0, ...spec.categories.map((_, i) => spec.values.reduce((s, row) => s + Math.min(0, row[i]), 0)));
    hi = Math.max(0, ...spec.categories.map((_, i) => spec.values.reduce((s, row) => s + Math.max(0, row[i]), 0)));
  } else {
    lo = Math.min(0, min);
    hi = Math.max(0, max);
  }
  if (hi <= lo) hi = lo + 1;
  return niceTicks(lo, hi, spec.options.yTicks ?? 5);
}

// 唯一公开渲染入口：ChartSpec + Token + 尺寸 → 确定性 SVG 字符串
export function chartToSVG(spec: ChartSpec, token: DesignToken, W: number, H: number): string {
  const pad = Math.round(Math.min(W, H) * 0.06);
  const fs = token.type.scale[0];
  const titleH = spec.options.title ? Math.round(token.type.scale[2] * 1.7) : 0;
  const noAxis = spec.type === 'pie' || spec.type === 'timeline';
  const axisW = noAxis ? 0 : Math.round(fs * 2.6);
  const axisH = noAxis ? 0 : Math.round(fs * 2.4);
  const plotW = Math.max(60, W - pad * 2 - axisW);
  const legendRows = countLegendRows(spec, token, plotW);
  const legendH = legendRows > 0 ? Math.round(fs * (0.8 + legendRows * 1.8)) : 0;
  const plot: PlotBox = {
    x: pad + axisW,
    y: pad + titleH,
    w: plotW,
    h: Math.max(60, H - pad * 2 - titleH - legendH - axisH),
  };
  const scale = domainFor(spec);
  const derived = palette(token, spec.series.length);
  const colors = spec.series.map((s, i) => safeSeriesColor(s.color, derived[i] || derived[0]));
  const ctx: ChartCtx = { W, H, token, plot, spec, colors, scale };

  const parts: string[] = [];
  // svgOpen：属性顺序写死，aria-label 取自标题（无时间戳）
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(spec.options.title || '图表')}">`);
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${token.color.bg}"/>`);
  if (spec.options.title) {
    const fullTitle = spec.options.unit ? `${spec.options.title}（${spec.options.unit}）` : spec.options.title;
    parts.push(textEl(pad, pad + token.type.scale[2], fullTitle, token.color.fg, token.type.scale[2], 'start', 700));
  }
  if (axisW) parts.push(gridAndAxes(spec, scale, plot, token, pad));
  parts.push(drawShapes(spec, ctx));
  if (spec.series.length > 1) parts.push(legend(spec, colors, plot, token, H - pad));
  parts.push('</svg>');
  return parts.join('');
}

// 确定性高度估算：layout 与 renderer 共用同一公式（施工图 §7）
// render 内部 overhead ≈ pad*2 + titleH + legendH + axisH，公式须为此预留足够绘图区
export function chartHeight(spec: ChartSpec, token: DesignToken, availW?: number): number {
  const fs = token.type.scale[0];
  const noAxis = spec.type === 'pie' || spec.type === 'timeline';
  const axisW = noAxis ? 0 : Math.round(fs * 2.6);
  const estPlotW = Math.max(60, (availW ?? (token.canvas.width - token.space.cardPadding * 2)) - axisW - 40);
  const legendRows = countLegendRows(spec, token, estPlotW);
  // 单行图例沿用旧公式（fs * 2.6，不取整）保证默认路径逐字节不变；多行才用换行后的行高
  const legendH = legendRows > 0
    ? (legendRows === 1 ? fs * 2.6 : Math.round(fs * (0.8 + legendRows * 1.8)))
    : 0;
  const axisH = noAxis ? 0 : fs * 2.4;
  const titleH = spec.options.title ? token.type.scale[2] * 1.7 : 0;
  const overhead = token.space.cardPadding * 0.4 + titleH + legendH + axisH + 40;
  let plotH: number;
  switch (spec.type) {
    case 'bar':
    case 'stacked-bar':
      plotH = Math.max(280, spec.categories.length * fs * 2.2);
      break;
    case 'line':
      plotH = 320;
      break;
    case 'timeline':
      plotH = 260;
      break;
    case 'pie':
      plotH = 360;
      break;
  }
  return Math.round(overhead + plotH);
}
