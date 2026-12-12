// 图表引擎 · 数据契约（施工图 §3）
// 纯类型 + 固定默认值，无 IO、无随机，可被浏览器直接复用。

export type ChartType = 'bar' | 'line' | 'timeline' | 'pie' | 'stacked-bar';

export interface ChartSeries {
  name: string;
  color?: string;          // 显式指定则覆盖 token 派生色
}

export interface ChartOptions {
  title?: string;
  unit?: string;           // 轴/标签单位，如 "万"
  horizontal?: boolean;    // bar 横置（预留，C2 先支持纵向）
  sorted?: 'asc' | 'desc' | 'none';
  showValues?: boolean;    // 数据点标注数值
  yTicks?: number;         // 期望刻度数，默认 5
  maxCategories?: number;  // 数据点上限，默认 40
}

export interface ChartSpec {
  type: ChartType;
  categories: string[];
  series: ChartSeries[];
  values: number[][];      // values[seriesIdx][categoryIdx]
  options: ChartOptions;
  sourceFormat: 'csv' | 'json';
}

// 固定默认值：不变量之一，保证同输入同输出
export const DEFAULT_OPTIONS: ChartOptions = {
  sorted: 'none',
  showValues: true,
  yTicks: 5,
  maxCategories: 40,
};

export const VALID_TYPES: readonly ChartType[] = ['bar', 'line', 'timeline', 'pie', 'stacked-bar'];
