// 尺度与刻度（施工图 §6.2-6.3）
// Nice ticks 用改进 Heckbert 1-2-5，让刻度落在 0/5/10 这类人看着舒服的整数上。
export interface NiceScale {
  ticks: number[];
  lo: number;
  hi: number;
  step: number;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function niceTicks(min: number, max: number, target = 5): NiceScale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error('niceTicks: 非有限数');
  let lo = min;
  let hi = max;
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) hi = lo + Math.max(1, Math.abs(lo) * 0.1);
  const range = hi - lo;
  const rough = range / Math.max(1, target);
  if (!Number.isFinite(rough) || rough <= 0) throw new Error('niceTicks: 数值范围无效');
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const residual = rough / mag;
  const mult = residual < 1.5 ? 1 : residual < 3 ? 2 : residual < 7 ? 5 : 10;
  const step = mult * mag;
  if (!Number.isFinite(step) || step <= 0) throw new Error('niceTicks: 刻度步长无效');
  const niceLo = Math.floor(lo / step) * step;
  const niceHi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  const count = Math.round((niceHi - niceLo) / step);
  if (!Number.isFinite(count) || count > 1000) throw new Error('niceTicks: 刻度数量过多');
  for (let i = 0; i <= count; i++) ticks.push(round6(niceLo + step * i));
  return { ticks, lo: niceLo, hi: niceHi, step };
}

export function domainOf(values: number[][]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const row of values) {
    for (const v of row) {
      if (!Number.isFinite(v)) throw new Error(`domainOf: 非有限值 ${v}`);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (min === Infinity) { min = 0; max = 1; }
  return { min, max };
}

// 线性 y 映射：值 → SVG 纵坐标（y 向下）
export function linearY(v: number, lo: number, hi: number, top: number, height: number): number {
  if (hi === lo) return top + height;
  return top + height - ((v - lo) / (hi - lo)) * height;
}

// 序数带中心：第 i 个类别的水平中心
export function bandX(i: number, count: number, left: number, width: number): number {
  const bandW = width / Math.max(1, count);
  return left + bandW * (i + 0.5);
}

export function bandCenters(count: number, left: number, width: number): number[] {
  return Array.from({ length: count }, (_, i) => bandX(i, count, left, width));
}

function parseDateUTC(raw: string): number {
  const s = raw.trim();
  const ym = s.match(/^(\d{4})-(\d{1,2})$/);
  if (ym) return Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 1);
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymd) return Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  const y = s.match(/^(\d{4})$/);
  if (y) return Date.UTC(Number(y[1]), 0, 1);
  return Date.parse(s);
}

// 时间线位置：全为合法日期则按 UTC 真实时间间隔（避免跨时区漂移），否则等距
export function timelinePositions(categories: string[], left: number, width: number): number[] {
  const dates = categories.map((c) => parseDateUTC(c));
  const allDates = dates.every((d) => !Number.isNaN(d));
  if (!allDates || categories.length < 2) {
    return categories.map((_, i) => left + width * (categories.length === 1 ? 0.5 : i / (categories.length - 1)));
  }
  const min = Math.min(...dates);
  const max = Math.max(...dates);
  if (min === max) return categories.map(() => left + width / 2);
  return dates.map((d) => left + width * ((d - min) / (max - min)));
}

export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(2)).toString();
}
