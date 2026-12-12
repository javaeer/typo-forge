// 图形图元（施工图 §6.7）
// 所有输出为 SVG 字符串片段，坐标经 f() 格式化，杜绝浮点尾差。
import { DesignToken } from '../types';
import { ChartSpec } from './types';
import { NiceScale, linearY, bandCenters, timelinePositions, fmtNum } from './scale';
import { palette } from './palette';
import { LabelState, placeLabels, ellipsize, textWidth } from './label';

export interface PlotBox { x: number; y: number; w: number; h: number }

export interface ChartCtx {
  W: number;
  H: number;
  token: DesignToken;
  plot: PlotBox;
  spec: ChartSpec;
  colors: string[];
  scale: NiceScale;
}

export function f(n: number): string {
  return Number(n.toFixed(2)).toString();
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function textEl(
  x: number, y: number, text: string, fill: string, size: number,
  anchor: 'start' | 'middle' | 'end' = 'start', weight = 400
): string {
  return `<text x="${f(x)}" y="${f(y)}" fill="${fill}" font-size="${f(size)}" font-weight="${weight}" text-anchor="${anchor}" font-family="Noto Sans CJK SC, sans-serif">${escapeXml(text)}</text>`;
}

function bar(ctx: ChartCtx, stacked: boolean): string {
  const { plot, colors, scale, spec, token } = ctx;
  const n = spec.categories.length;
  const m = spec.series.length;
  const bandW = plot.w / n;
  const groupGap = bandW * 0.2;
  const barW = (bandW - groupGap) / m;
  const zeroY = linearY(0, scale.lo, scale.hi, plot.y, plot.h);
  const parts: string[] = [];

  for (let i = 0; i < n; i++) {
    let acc = 0; // stacked 累加基线（数据值）
    for (let s = 0; s < m; s++) {
      const v = spec.values[s][i];
      let yTop: number;
      let yBottom: number;
      if (stacked) {
        const topVal = acc + Math.max(0, v);
        yTop = linearY(topVal, scale.lo, scale.hi, plot.y, plot.h);
        yBottom = linearY(acc, scale.lo, scale.hi, plot.y, plot.h);
        acc = topVal;
      } else {
        yTop = linearY(v, scale.lo, scale.hi, plot.y, plot.h);
        yBottom = zeroY;
      }
      const rectY = Math.min(yTop, yBottom);
      const rectH = Math.max(1, Math.abs(yBottom - yTop));
      const x = plot.x + bandW * i + groupGap / 2 + barW * s;
      parts.push(`<rect x="${f(x)}" y="${f(rectY)}" width="${f(Math.max(1, barW - 2))}" height="${f(rectH)}" rx="${token.radius}" fill="${colors[s]}"/>`);
      if (spec.options.showValues) {
        const cx = x + barW / 2;
        // 靠右缘的标注改为 end 锚点内收，避免压到绘图区外
        const atRight = cx > plot.x + plot.w - token.type.scale[0];
        parts.push(textEl(atRight ? plot.x + plot.w - 4 : cx, rectY - 8, fmtNum(v), token.color.fg, token.type.scale[0], atRight ? 'end' : 'middle'));
      }
    }
  }
  return parts.join('');
}

function line(ctx: ChartCtx): string {
  const { plot, colors, scale, spec, token } = ctx;
  const n = spec.categories.length;
  const xs = bandCenters(n, plot.x, plot.w);
  const parts: string[] = [];
  for (let s = 0; s < spec.series.length; s++) {
    const pts = spec.values[s].map((v, i) => `${f(xs[i])},${f(linearY(v, scale.lo, scale.hi, plot.y, plot.h))}`).join(' ');
    parts.push(`<polyline points="${pts}" fill="none" stroke="${colors[s]}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`);
    for (let i = 0; i < n; i++) {
      const v = spec.values[s][i];
      const y = linearY(v, scale.lo, scale.hi, plot.y, plot.h);
      parts.push(`<circle cx="${f(xs[i])}" cy="${f(y)}" r="5" fill="${colors[s]}" stroke="${token.color.bg}" stroke-width="2"/>`);
      if (spec.options.showValues) {
        parts.push(textEl(xs[i], y - 14, fmtNum(v), token.color.fg, token.type.scale[0], 'middle'));
      }
    }
  }
  return parts.join('');
}

function pie(ctx: ChartCtx): string {
  const { plot, colors, scale, spec, token } = ctx;
  const vals = spec.values[0];
  const total = vals.reduce((a, b) => a + b, 0);
  if (total <= 0) return textEl(plot.x + plot.w / 2, plot.y + plot.h / 2, '无有效数据', token.color.muted, token.type.scale[0], 'middle');
  const cx = plot.x + plot.w / 2;
  const cy = plot.y + plot.h / 2;
  const r = Math.min(plot.w, plot.h) / 2 - 12;
  // 饼图按数据点（扇区）着色，而非按 series（饼图只有 1 个 series）
  const sliceColors = palette(token, vals.length);
  let angle = -Math.PI / 2;
  const parts: string[] = [];
  vals.forEach((v, i) => {
    const a2 = angle + (2 * Math.PI * v) / total;
    const color = sliceColors[i];
    if (v === total) {
      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${color}"/>`);
    } else if (v > 0) {
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(a2);
      const y2 = cy + r * Math.sin(a2);
      const large = a2 - angle > Math.PI ? 1 : 0;
      parts.push(`<path d="M ${f(cx)} ${f(cy)} L ${f(x1)} ${f(y1)} A ${f(r)} ${f(r)} 0 ${large} 1 ${f(x2)} ${f(y2)} Z" fill="${color}" stroke="${token.color.bg}" stroke-width="2"/>`);
    }
    if (spec.options.showValues && v > 0) {
      const mid = (angle + a2) / 2;
      const lr = r + 26;
      const lx = cx + lr * Math.cos(mid);
      const ly = cy + lr * Math.sin(mid);
      const pct = Math.round((v / total) * 100);
      parts.push(textEl(lx, ly, `${pct}%`, token.color.muted, token.type.scale[0], 'middle'));
    }
    angle = a2;
  });
  return parts.join('');
}

function timeline(ctx: ChartCtx): string {
  const { plot, colors, scale, spec, token } = ctx;
  const xs = timelinePositions(spec.categories, plot.x + 24, plot.w - 48);
  const y = plot.y + plot.h / 2;
  const fs = token.type.scale[0];
  const labels: LabelState[] = placeLabels(spec.categories, plot.h, fs * 1.5);
  const parts: string[] = [
    `<line x1="${f(plot.x)}" y1="${f(y)}" x2="${f(plot.x + plot.w)}" y2="${f(y)}" stroke="${token.color.border}" stroke-width="4"/>`,
  ];
  xs.forEach((x, i) => {
    const up = i % 2 === 0;
    const ny = up ? y - 44 : y + 44;
    parts.push(`<line x1="${f(x)}" y1="${f(y)}" x2="${f(x)}" y2="${f(ny)}" stroke="${token.color.accent}" stroke-width="3"/>`);
    parts.push(`<circle cx="${f(x)}" cy="${f(ny)}" r="8" fill="${colors[0]}" stroke="${token.color.bg}" stroke-width="3"/>`);
    if (labels[i].visible) {
      const ly = up ? ny - 22 : ny + 32;
      parts.push(textEl(x, ly, ellipsize(labels[i].text, 110, fs), token.color.fg, fs, 'middle'));
    }
    // 时间线的语义核心是"日期+节点"，数值标注会与竖线/标签挤在一起，故不绘制数值。
    // 节点本身已用文字标签表达（如 2024-01），无需再标迭代序号。
  });
  return parts.join('');
}

export function drawShapes(spec: ChartSpec, ctx: ChartCtx): string {
  // 确保 colors 存在（无 series 时兜底）
  const safeCtx: ChartCtx = {
    ...ctx,
    colors: ctx.colors.length ? ctx.colors : palette(ctx.token, Math.max(1, spec.series.length)),
  };
  switch (spec.type) {
    case 'bar': return bar(safeCtx, false);
    case 'stacked-bar': return bar(safeCtx, true);
    case 'line': return line(safeCtx);
    case 'pie': return pie(safeCtx);
    case 'timeline': return timeline(safeCtx);
  }
}

// 供 x 轴标签使用
export { placeLabels, ellipsize, textWidth };
