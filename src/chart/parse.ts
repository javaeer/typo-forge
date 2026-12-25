// 图表解析：CSV/JSON → ChartSpec，五条不变量校验（施工图 §6.1）
// 铁律：不插值、不估算、不改写数据；非法数据明确报错、不静默降级。
import { ChartSpec, ChartOptions, ChartType, DEFAULT_OPTIONS, VALID_TYPES } from './types';

// 支持引号包裹逗号的 CSV 单行切分
export function splitCSVLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const SAFE_CHART_COLOR = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;

// 解析首部 key=value 选项行（CSV 模式）——支持一行多个 key=value
function parseOptionLine(line: string): Partial<ChartOptions> | null {
  const t = line.trim();
  if (!/^[a-zA-Z]+\s*=/.test(t)) return null;
  const unquote = (v: string) => v.replace(/^['"]|['"]$/g, '');
  const parsers: Record<string, (v: string) => unknown> = {
    title: unquote,
    unit: unquote,
    horizontal: (v) => {
      if (v !== 'true' && v !== 'false') throw new Error(`图表选项 horizontal 须为 true/false，收到：${v}`);
      return v === 'true';
    },
    sorted: (v) => {
      if (v !== 'asc' && v !== 'desc' && v !== 'none') throw new Error(`图表选项 sorted 须为 asc/desc/none，收到：${v}`);
      return v;
    },
    showValues: (v) => {
      if (v !== 'true' && v !== 'false') throw new Error(`图表选项 showValues 须为 true/false，收到：${v}`);
      return v === 'true';
    },
    yTicks: (v) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 2 || n > 20) throw new Error(`图表选项 yTicks 须为 2..20 的整数，收到：${v}`);
      return n;
    },
    maxCategories: (v) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) throw new Error(`图表选项 maxCategories 须为正整数，收到：${v}`);
      return n;
    },
  };
  // 只有整行都由合法的 key=value 选项组成时才视为选项行，避免把首列含 `=` 的 CSV（如 A=1,2）误吞
  const pairs: { key: string; val: string }[] = [];
  const re = /([a-zA-Z]+)\s*=\s*("[^"]*"|'[^']*'|\S+)/g;
  let lastEnd = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    if (t.slice(lastEnd, m.index).trim() !== '') return null;
    if (!(m[1] in parsers)) return null;
    pairs.push({ key: m[1], val: m[2] });
    lastEnd = re.lastIndex;
  }
  if (!pairs.length || t.slice(lastEnd).trim() !== '') return null;
  const out: Partial<ChartOptions> = {};
  for (const { key, val } of pairs) {
    (out as Record<string, unknown>)[key] = parsers[key](val);
  }
  return out;
}

function parseCSV(raw: string, type: ChartType, optOverrides: Partial<ChartOptions>): ChartSpec {
  const lines = raw.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '');
  if (!lines.length) throw new Error('图表数据为空');
  const header = splitCSVLine(lines[0]);
  if (header.length < 2) throw new Error('CSV 至少需要两列：第 1 列为类别标签，其后为数据系列');
  if (header.slice(1).some((h) => !h)) throw new Error('数据系列名不能为空');

  const categories: string[] = [];
  const values: number[][] = header.slice(1).map(() => []);
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCSVLine(lines[i]);
    if (cells.length !== header.length) {
      throw new Error(`第 ${i + 1} 行列数不匹配：期望 ${header.length}，实得 ${cells.length}`);
    }
    categories.push(cells[0]);
    for (let j = 1; j < header.length; j++) {
      const cell = cells[j].trim();
      if (cell === '') {
        throw new Error(`第 ${i + 1} 行第 ${j + 1} 列为空，不能补零（铁律：不插值、不估算）`);
      }
      const num = Number(cell);
      if (!Number.isFinite(num)) {
        throw new Error(`第 ${i + 1} 行「${cells[j]}」不是合法数值`);
      }
      values[j - 1].push(num);
    }
  }
  if (!categories.length) throw new Error('图表至少需要一个数据行');
  return validateSpec({
    type,
    categories,
    series: header.slice(1).map((name) => ({ name })),
    values,
    options: { ...DEFAULT_OPTIONS, ...optOverrides },
    sourceFormat: 'csv',
  });
}

function parseJSON(raw: string, type: ChartType, optOverrides: Partial<ChartOptions>): ChartSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error('JSON 解析失败：' + (e as Error).message);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON 图表顶层必须是对象');
  }
  const obj = parsed as Record<string, unknown>;
  const resolvedType = (obj.type as ChartType) || type;
  if (!VALID_TYPES.includes(resolvedType)) throw new Error(`未知图表类型：${resolvedType}`);
  // E7：JSON 里的 categories/series/values 必须是数组 —— 非数组（字符串/对象/数字）
  // 会让后续 .length / 下标行为变成谜，这里明确报中文错而不是静默当空数组
  if (obj.categories !== undefined && !Array.isArray(obj.categories)) throw new Error('JSON 图表字段 categories 必须是数组');
  if (obj.series !== undefined && !Array.isArray(obj.series)) throw new Error('JSON 图表字段 series 必须是数组');
  if (obj.values !== undefined && !Array.isArray(obj.values)) throw new Error('JSON 图表字段 values 必须是数组');
  const rawValues = (obj.values as unknown[] | undefined) || [];
  for (let i = 0; i < rawValues.length; i++) {
    if (!Array.isArray(rawValues[i])) throw new Error(`JSON 图表字段 values 第 ${i + 1} 项必须是数组`);
  }
  const options: ChartOptions = { ...DEFAULT_OPTIONS, ...((obj.options as Partial<ChartOptions>) || {}), ...optOverrides };
  // C21：JSON 模式的 title 以前被忽略（CSV 走选项行）—— 这里补上，显式覆盖仍优先
  if (obj.title !== undefined && options.title === undefined) options.title = String(obj.title);
  return validateSpec({
    type: resolvedType,
    categories: (obj.categories as string[]) || [],
    series: (obj.series as ChartSpec['series']) || [],
    values: (obj.values as number[][]) || [],
    options,
    sourceFormat: 'json',
  });
}

// 五条不变量（施工图 §3）——违反即抛错，绝不静默降级
export function validateSpec(spec: ChartSpec): ChartSpec {
  const errs: string[] = [];
  const { type, categories, series, values, options } = spec;

  if (!VALID_TYPES.includes(type)) errs.push(`未知图表类型：${type}`);
  if (!categories.length) errs.push('至少需要一个类别（数据点）');
  if (!series.length) errs.push('至少需要一个数据系列');
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!s || typeof s !== 'object' || typeof s.name !== 'string' || !s.name.trim()) {
      errs.push(`第 ${i + 1} 个系列缺少合法名称`);
    } else if (s.color !== undefined && (typeof s.color !== 'string' || !SAFE_CHART_COLOR.test(s.color.trim()))) {
      errs.push(`系列「${s.name}」的颜色值非法：${String(s.color)}`);
    }
  }
  if (options.yTicks !== undefined && (!Number.isInteger(options.yTicks) || options.yTicks < 2 || options.yTicks > 20)) {
    errs.push(`刻度数 yTicks 须为 2..20 的整数：${String(options.yTicks)}`);
  }
  if (values.length !== series.length) {
    errs.push(`系列数(${series.length})与数据行数(${values.length})不一致`);
  }
  for (let i = 0; i < values.length; i++) {
    if (values[i].length !== categories.length) {
      errs.push(`系列「${series[i]?.name || i}」数据点数(${values[i].length})与类别数(${categories.length})不一致`);
    }
    values[i].forEach((v, j) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errs.push(`系列「${series[i]?.name || i}」第 ${j + 1} 个值非法：${v}`);
      }
    });
  }
  if (type === 'pie') {
    if (series.length !== 1) errs.push('饼图只支持单个数据系列');
    if (values[0]?.some((v) => v < 0)) errs.push('饼图不支持负值');
  }
  if (type === 'timeline') {
    for (const c of categories) {
      const asDate = Date.parse(c);
      const asNum = Number(c);
      if (Number.isNaN(asDate) && !Number.isFinite(asNum)) {
        errs.push(`时间线类别「${c}」无法解析为日期或数字`);
      }
    }
  }
  // E7：maxCategories 是安全阀不是开关 —— 传 999999 也不能绕过，硬上限 200
  const rawMax = Number(options.maxCategories ?? 40);
  const max = Math.min(200, Math.max(1, Number.isFinite(rawMax) ? Math.floor(rawMax) : 40));
  if (categories.length > max) {
    errs.push(`数据点 ${categories.length} 超过上限 ${max}，请先降采样（铁律：引擎不改写数据）`);
  }
  if (errs.length) throw new Error(errs.join('；'));

  // 显式排序（仅当用户要求，属于用户意图而非引擎改写）
  if (options.sorted && options.sorted !== 'none' && type !== 'timeline') {
    const idx = categories.map((_, i) => i);
    const dir = options.sorted === 'asc' ? 1 : -1;
    idx.sort((a, b) => dir * (values[0][a] - values[0][b]));
    spec.categories = idx.map((i) => categories[i]);
    spec.values = values.map((row) => idx.map((i) => row[i]));
  }
  return spec;
}

// 统一入口：lang 形如 "chart" / "chart bar" / "chart pie"
export function parseChart(raw: string, lang: string): ChartSpec {
  // 兼容施工图语法 `chart bar` 与 `chart:bar`，以空格写法为准
  const rest = lang.trim().replace(/^chart/i, '').trim().replace(/^:/, '').trim();
  const type = (rest || 'bar') as ChartType;
  if (!VALID_TYPES.includes(type)) throw new Error(`未知图表类型：${type}`);

  const lines = raw.split('\n');
  const optOverrides: Partial<ChartOptions> = {};
  let cursor = 0;
  while (cursor < lines.length) {
    const parsed = parseOptionLine(lines[cursor]);
    if (!parsed) break;
    Object.assign(optOverrides, parsed);
    cursor++;
  }
  const body = lines.slice(cursor).join('\n').trim();
  if (!body) throw new Error('图表数据为空');
  return body.startsWith('{') || body.startsWith('[')
    ? parseJSON(body, type, optOverrides)
    : parseCSV(body, type, optOverrides);
}
