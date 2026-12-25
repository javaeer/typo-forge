// 块级表单（v2.7）—— 自造语法的「源码投影」单一真源
//
// 架构（施工图 §二）：表单不是第二份状态，是源码的投影。
//   读：formOf() 从 IR 提取字段；文本类字段回源取原文，保住 **行内标记**
//   写：renderFormSource() 生成标准源码行 → applyForm() 只替换该块的行区间
// 铁律：默认（不点表单）逐字节不变；非法输入一律中文报错，不静默降级。
import { Block, TableAlign } from './types';
import { ImageFrame, FRAME_MIN, FRAME_MAX, formatImageFrameArgs, parseImageFrameArgs } from './design/image-frame';
import { ChartType, ChartOptions, VALID_TYPES, DEFAULT_OPTIONS } from './chart/types';
import { splitCSVLine } from './chart/parse';
import { htmlToPlain } from './inline';
import { addQuote, stripQuote } from './rewrite';
import { FOOTNOTE_FORM_RE, FOOTNOTE_ID_RE } from './parser';

export interface ImageForm {
  kind: 'image';
  alt: string;
  src: string;
  frame: ImageFrame;
}
export interface StatForm {
  kind: 'stat';
  value: string;
  label: string;
  note: string;
}
export interface QuoteForm {
  kind: 'quote';
  cite: string;
  text: string;
}
export interface StepsForm {
  kind: 'steps';
  title: string;
  items: string[];
}
export interface ChartForm {
  kind: 'chart';
  chartType: ChartType;
  categoryLabel?: string;
  categories: string[];
  series: { name: string; values: number[] }[];
  options: ChartOptions;
}
export interface TableForm {
  kind: 'table';
  head: string[];
  rows: string[][];
  align: TableAlign[];
}
export interface DeflistForm {
  kind: 'deflist';
  items: { term: string; def: string }[];
}
export interface FootnotesForm {
  kind: 'footnotes';
  items: { id: string; text: string }[];
}

export type BlockForm =
  | ImageForm | StatForm | QuoteForm | StepsForm
  | ChartForm | TableForm | DeflistForm | FootnotesForm;

export type FormKind = BlockForm['kind'];

/** 哪些块有表单（守门测试据此检查「自造语法必有表单」） */
export const FORM_KINDS: readonly FormKind[] = [
  'image', 'stat', 'quote', 'steps', 'chart', 'table', 'deflist', 'footnotes',
];

// ---- 上限（硬边界，服务端为准） ----
export const FORM_LIMITS = {
  alt: 300,
  statValue: 40,
  statLabel: 200,
  statNote: 200,
  quoteCite: 60,
  quoteText: 2000,
  stepsTitle: 60,
  stepsItems: 50,
  stepsItemLen: 200,
  chartCategories: 40,
  chartSeries: 6,
  chartName: 40,
  tableCols: 12,
  tableRows: 200,
  cellLen: 500,
  defItems: 100,
  defLen: 300,
  footItems: 100,
  footText: 500,
} as const;

// 除换行外的控制字符一律拒绝（防注入不可见字节）
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function text(v: unknown, label: string, max: number, multiline = false): string {
  if (typeof v !== 'string') throw new Error(`${label}必须是文本`);
  const s = v.replace(/\r\n?/g, '\n');
  if (CTRL.test(s)) throw new Error(`${label}包含不可见的控制字符`);
  if (!multiline && s.includes('\n')) throw new Error(`${label}不能换行`);
  if (s.length > max) throw new Error(`${label}过长：${s.length} 字，上限 ${max} 字`);
  return multiline ? s.replace(/\s+$/, '') : s.trim();
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], label: string): T {
  const s = String(v ?? '');
  if (!(allowed as readonly string[]).includes(s)) {
    throw new Error(`${label}取值非法：${s || '空'}（可选 ${allowed.join(' / ')}）`);
  }
  return s as T;
}

function intIn(v: unknown, min: number, max: number, label: string, integer = true): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${label}必须是数字`);
  if (n < min || n > max) throw new Error(`${label}须在 ${min}..${max} 之间，收到：${v}`);
  if (integer && !Number.isInteger(n)) throw new Error(`${label}须为整数，收到：${v}`);
  return n;
}

// ---- 源码 → 原文（保住行内标记） ----

function sourceLines(markdown: string, block: Block): string[] | null {
  if (!block.src) return null;
  const all = markdown.replace(/\r\n/g, '\n').split('\n');
  const { start, end } = block.src;
  if (start < 0 || end >= all.length || start > end) return null;
  const depth = block.quoteDepth || 0;
  return all.slice(start, end + 1).map((l) => (depth ? stripQuote(l, depth) : l));
}

/** 指令块围栏体：去首行（:::kind …）与末行（:::），每行 trim —— 与 parser 同规则 */
function fenceBody(lines: string[]): string[] {
  const body = lines.slice(1);
  if (body.length && body[body.length - 1].trim() === ':::') body.pop();
  return body.map((l) => l.trim());
}

const stripStepMarker = (l: string) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '');

function splitCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (s[i] === '|') { cells.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

// ---- IR → 表单 ----

export function formOf(block: Block, markdown?: string): BlockForm | null {
  const src = markdown ? sourceLines(markdown, block) : null;

  if (block.type === 'image' && block.image) {
    return {
      kind: 'image',
      alt: block.image.alt,
      src: block.image.src,
      frame: { ...(block.image.frame || {}) },
    };
  }

  if (block.type === 'directive' && block.directive) {
    const d = block.directive;
    if (d.kind === 'stat') {
      return { kind: 'stat', value: d.value, label: d.label, note: d.note };
    }
    if (d.kind === 'quote') {
      const body = src ? fenceBody(src).join('\n') : htmlToPlain(block.text);
      return { kind: 'quote', cite: d.value, text: body };
    }
    const items = src
      ? fenceBody(src).map(stripStepMarker).filter(Boolean)
      : d.items.map((it) => htmlToPlain(it));
    return { kind: 'steps', title: d.value, items };
  }

  if (block.type === 'chart' && block.chart) {
    const c = block.chart;
    let categoryLabel: string | undefined;
    if (src && c.sourceFormat === 'csv') {
      const inner = src.slice(1, src.length > 1 && /^\s*(`{3,}|~{3,})\s*$/.test(src[src.length - 1]) ? -1 : undefined);
      let cursor = 0;
      while (cursor < inner.length && (!inner[cursor].trim() || /^[a-zA-Z]+\s*=/.test(inner[cursor].trim()))) cursor++;
      if (inner[cursor]) {
        const header = splitCSVLine(inner[cursor]);
        if (header[0] && header[0] !== '类别') categoryLabel = header[0];
      }
    }
    return {
      kind: 'chart',
      chartType: c.type,
      ...(categoryLabel ? { categoryLabel } : {}),
      categories: [...c.categories],
      series: c.series.map((s, i) => ({ name: s.name, values: [...(c.values[i] || [])] })),
      options: { ...c.options },
    };
  }

  if (block.type === 'table' && block.table) {
    const t = block.table;
    if (src && src.length >= 2) {
      // 源码有：用原文（保住单元格里的 **行内标记**）
      const head = splitCells(src[0]);
      const align = splitCells(src[1]).map((c) => {
        const l = c.startsWith(':'), r = c.endsWith(':');
        return (l && r ? 'center' : r ? 'right' : 'left') as TableAlign;
      });
      const rows = src.slice(2).filter((l) => l.trim() !== '').map((l) => {
        const cells = splitCells(l);
        return head.map((_, k) => cells[k] ?? '');
      });
      return { kind: 'table', head, rows, align: head.map((_, k) => align[k] || 'left') };
    }
    return {
      kind: 'table',
      head: t.head.map((c) => htmlToPlain(c)),
      rows: t.rows.map((r) => r.map((c) => htmlToPlain(c))),
      align: [...t.align],
    };
  }

  if (block.type === 'deflist' && block.defList) {
    if (src) {
      const items: { term: string; def: string }[] = [];
      let term = '';
      for (const l of src) {
        const m = l.match(/^\s*:\s+(.*)$/);
        if (m) { items.push({ term, def: m[1].trim() }); continue; }
        if (l.trim()) term = l.trim();
      }
      return { kind: 'deflist', items };
    }
    return {
      kind: 'deflist',
      items: block.defList.map((it) => ({ term: htmlToPlain(it.term), def: htmlToPlain(it.def) })),
    };
  }

  if (block.type === 'footnotes' && block.footnotes) {
    // A1：优先按每条 note.src 精确取原文（含缩进续行），分散脚注之间的正文行一概不碰；
    // 无 src 的历史调用回退为正文行正则扫描（兼容前导空格，不隐式放宽解析侧）。
    if (src && block.footnotes.every((n) => n.src)) {
      const all = markdown ? markdown.replace(/\r\n/g, '\n').split('\n') : [];
      const depth = block.quoteDepth || 0;
      const items = block.footnotes.map((n) => {
        const s = n.src!;
        const seg = all.slice(s.start, s.end + 1).map((l) => (depth ? stripQuote(l, depth) : l));
        const head = seg[0].match(FOOTNOTE_FORM_RE);
        const body = [head ? head[2].trim() : '', ...seg.slice(1).map((l) => l.trim())].filter(Boolean);
        return { id: head ? head[1].trim() : n.id, text: body.join(' ') };
      });
      return { kind: 'footnotes', items };
    }
    if (src) {
      const items: { id: string; text: string }[] = [];
      for (const l of src) {
        const m = l.match(FOOTNOTE_FORM_RE);
        if (m) items.push({ id: m[1].trim(), text: m[2].trim() });
      }
      return { kind: 'footnotes', items };
    }
    return {
      kind: 'footnotes',
      items: block.footnotes.map((n) => ({ id: n.id, text: htmlToPlain(n.text) })),
    };
  }

  return null;
}

// ---- 表单 → 源码 ----

/** CSV 单元格：含逗号/引号/首尾空格时用双引号包裹，内部引号翻倍（parser 支持） */
function csvCell(s: string): string {
  if (/[",]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function optVal(s: string): string {
  if (/[\s=,"']/.test(s)) return '"' + s + '"';
  return s;
}

export function renderFormSource(form: BlockForm): string[] {
  switch (form.kind) {
    case 'image': {
      const args = formatImageFrameArgs(form.frame);
      const needAngle = /[\s)]/.test(form.src) && !/^<.*>$/.test(form.src);
      const target = needAngle ? `<${form.src}>` : form.src;
      return [`![${form.alt}](${target})${args ? `{${args}}` : ''}`];
    }
    case 'stat':
      return [`:::stat ${form.value}`, form.label, ...(form.note ? [form.note] : []), ':::'];
    case 'quote':
      return [`:::quote${form.cite ? ' ' + form.cite : ''}`, ...form.text.split('\n'), ':::'];
    case 'steps':
      return [`:::steps${form.title ? ' ' + form.title : ''}`, ...form.items, ':::'];
    case 'chart': {
      const lines = ['```chart ' + form.chartType];
      const o = form.options;
      const opts: string[] = [];
      if (o.title) opts.push(`title=${optVal(o.title)}`);
      if (o.unit) opts.push(`unit=${optVal(o.unit)}`);
      if (o.horizontal) opts.push('horizontal=true');
      if (o.sorted && o.sorted !== 'none') opts.push(`sorted=${o.sorted}`);
      if (o.showValues === false) opts.push('showValues=false');
      if (o.yTicks !== undefined && o.yTicks !== DEFAULT_OPTIONS.yTicks) opts.push(`yTicks=${o.yTicks}`);
      if (o.maxCategories !== undefined && o.maxCategories !== DEFAULT_OPTIONS.maxCategories) {
        opts.push(`maxCategories=${o.maxCategories}`);
      }
      if (opts.length) lines.push(opts.join(' '));
      lines.push([form.categoryLabel || '类别', ...form.series.map((s) => s.name)].map(csvCell).join(','));
      form.categories.forEach((c, i) => {
        const vals = form.series.map((s) => {
          const v = s.values[i];
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            throw new Error(`系列「${s.name}」第 ${i + 1} 个值缺失或非法，不能自动补零`);
          }
          return String(v);
        });
        lines.push([csvCell(c), ...vals].join(','));
      });
      lines.push('```');
      return lines;
    }
    case 'table': {
      const head = form.head.map((c) => c.replace(/\|/g, '\\|'));
      const sep = form.align.map((a) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : '---'));
      const rows = form.rows.map((r) => form.head.map((_, k) => (r[k] ?? '').replace(/\|/g, '\\|')));
      return [
        `| ${head.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
        ...rows.map((r) => `| ${r.join(' | ')} |`),
      ];
    }
    case 'deflist':
      return form.items.flatMap((it) => [it.term, `: ${it.def}`]);
    case 'footnotes':
      return form.items.map((it) => `[^${it.id}]: ${it.text}`);
  }
}

// ---- 客户端输入 → 校验后的表单（服务端必须重跑） ----

export function validateForm(raw: unknown, expected: FormKind | string): BlockForm {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('表单数据格式不对');
  const f = raw as Record<string, unknown>;
  const kind = String(f.kind || '');
  if (kind !== expected) throw new Error(`表单类型不匹配：期望 ${expected}，收到 ${kind || '空'}`);

  if (kind === 'image') {
    const alt = text(f.alt ?? '', '题注', FORM_LIMITS.alt);
    if (alt.includes(']')) throw new Error('题注里不能有 ]（会截断图片语法）');
    const src = text(f.src ?? '', '图片路径', 500);
    if (!src) throw new Error('图片路径为空');
    if (/[<>]/.test(src)) throw new Error('图片路径里不能有尖括号');
    let frame: ImageFrame = {};
    if (f.frame !== undefined) {
      if (typeof f.frame !== 'object' || f.frame === null || Array.isArray(f.frame)) {
        throw new Error('装裱帧数据格式不对');
      }
      const fr = f.frame as Record<string, unknown>;
      // 先按各字段自身上下界校验数字类型与范围，再序列化交给 parseImageFrameArgs
      const bounds: readonly [keyof typeof fr & string, keyof typeof FRAME_MIN, boolean][] = [
        ['borderWidth', 'border-width', true],
        ['radius', 'radius', true],
        ['pad', 'pad', true],
        ['rotate', 'rotate', false],
      ];
      for (const [prop, key, isInt] of bounds) {
        if (fr[prop] !== undefined) intIn(fr[prop], FRAME_MIN[key], FRAME_MAX[key], `装裱参数 ${prop}`, isInt);
      }
      const rawArgs = formatImageFrameArgs(f.frame as ImageFrame);
      frame = rawArgs ? parseImageFrameArgs(rawArgs) : {};
    }
    return { kind: 'image', alt, src, frame };
  }

  if (kind === 'stat') {
    const value = text(f.value ?? '', '数值', FORM_LIMITS.statValue);
    if (!value) throw new Error('数值不能为空（例如 87%）');
    const label = text(f.label ?? '', '说明句', FORM_LIMITS.statLabel);
    if (!label) throw new Error('说明句不能为空：大数字必须说清它代表什么');
    const note = text(f.note ?? '', '来源', FORM_LIMITS.statNote);
    return { kind: 'stat', value, label, note };
  }

  const hasFenceBreaker = (s: string) => s.split('\n').some((l) => /^\s*(?::::|`{3,}|~{3,})/.test(l));

  if (kind === 'quote') {
    const cite = text(f.cite ?? '', '署名', FORM_LIMITS.quoteCite);
    const body = text(f.text ?? '', '引文', FORM_LIMITS.quoteText, true);
    if (!body.trim()) throw new Error('引文不能为空');
    if (hasFenceBreaker(body)) throw new Error('引文不能包含以 ::: 或代码围栏（```/~~~）开头的行');
    return { kind: 'quote', cite, text: body };
  }

  if (kind === 'steps') {
    const title = text(f.title ?? '', '步骤标题', FORM_LIMITS.stepsTitle);
    const rawItems = f.items;
    if (!Array.isArray(rawItems)) throw new Error('步骤条目应为列表');
    if (!rawItems.length) throw new Error('步骤至少要有一条');
    if (rawItems.length > FORM_LIMITS.stepsItems) {
      throw new Error(`步骤最多 ${FORM_LIMITS.stepsItems} 条，收到 ${rawItems.length} 条`);
    }
    const items = rawItems.map((it, i) => {
      const s = text(it, `第 ${i + 1} 步`, FORM_LIMITS.stepsItemLen);
      if (!s) throw new Error(`第 ${i + 1} 步不能为空`);
      if (hasFenceBreaker(s)) throw new Error(`第 ${i + 1} 步不能以 ::: 或代码围栏（\`\`\`/~~~）开头`);
      return s;
    });
    return { kind: 'steps', title, items };
  }

  if (kind === 'chart') {
    const chartType = oneOf(f.chartType, VALID_TYPES, '图表类型');
    const cats = f.categories;
    if (!Array.isArray(cats)) throw new Error('图表类别应为列表');
    if (!cats.length) throw new Error('图表至少需要一个类别');
    if (cats.length > FORM_LIMITS.chartCategories) {
      throw new Error(`图表类别最多 ${FORM_LIMITS.chartCategories} 个，收到 ${cats.length} 个`);
    }
    const categories = cats.map((c, i) => {
      const s = text(c, `第 ${i + 1} 个类别`, 60);
      if (!s) throw new Error(`第 ${i + 1} 个类别不能为空`);
      return s;
    });
    const rawSeries = f.series;
    if (!Array.isArray(rawSeries) || !rawSeries.length) throw new Error('图表至少需要一个数据系列');
    if (rawSeries.length > FORM_LIMITS.chartSeries) {
      throw new Error(`数据系列最多 ${FORM_LIMITS.chartSeries} 个，收到 ${rawSeries.length} 个`);
    }
    const series = rawSeries.map((s, i) => {
      if (!s || typeof s !== 'object') throw new Error(`第 ${i + 1} 个系列格式不对`);
      const so = s as Record<string, unknown>;
      const name = text(so.name ?? '', `第 ${i + 1} 个系列名`, FORM_LIMITS.chartName);
      if (!name) throw new Error(`第 ${i + 1} 个系列名不能为空`);
      if (!Array.isArray(so.values)) throw new Error(`系列「${name}」的数值应为列表`);
      if (so.values.length !== categories.length) {
        throw new Error(`系列「${name}」有 ${so.values.length} 个数值，但类别有 ${categories.length} 个`);
      }
      const values = so.values.map((v, k) => {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error(`系列「${name}」第 ${k + 1} 个值不是合法数值：${String(v)}`);
        return n;
      });
      return { name, values };
    });
    const ro = (f.options && typeof f.options === 'object' ? f.options : {}) as Record<string, unknown>;
    const options: ChartOptions = {};
    if (ro.title !== undefined && String(ro.title).trim()) {
      const t = text(ro.title, '图表标题', 60);
      if (/["']/.test(t)) throw new Error('图表标题里不能有引号');
      options.title = t;
    }
    if (ro.unit !== undefined && String(ro.unit).trim()) {
      const u = text(ro.unit, '单位', 12);
      if (/["']/.test(u)) throw new Error('单位里不能有引号');
      options.unit = u;
    }
    if (ro.horizontal !== undefined) options.horizontal = !!ro.horizontal;
    if (ro.sorted !== undefined) options.sorted = oneOf(ro.sorted, ['asc', 'desc', 'none'] as const, '排序');
    if (ro.showValues !== undefined) options.showValues = !!ro.showValues;
    if (ro.yTicks !== undefined) options.yTicks = intIn(ro.yTicks, 2, 12, '刻度数');
    if (ro.maxCategories !== undefined) options.maxCategories = intIn(ro.maxCategories, 1, 200, '类别上限');
    const categoryLabel = f.categoryLabel !== undefined ? text(f.categoryLabel, '类别表头', 40) : undefined;
    return { kind: 'chart', chartType, ...(categoryLabel ? { categoryLabel } : {}), categories, series, options };
  }

  if (kind === 'table') {
    const rawHead = f.head;
    if (!Array.isArray(rawHead) || !rawHead.length) throw new Error('表格至少要有一列');
    if (rawHead.length > FORM_LIMITS.tableCols) {
      throw new Error(`表格最多 ${FORM_LIMITS.tableCols} 列，收到 ${rawHead.length} 列`);
    }
    const head = rawHead.map((c, i) => {
      const s = text(c, `表头第 ${i + 1} 列`, FORM_LIMITS.cellLen);
      if (!s) throw new Error(`表头第 ${i + 1} 列不能为空`);
      return s;
    });
    const rawRows = f.rows;
    if (!Array.isArray(rawRows)) throw new Error('表格数据行应为列表');
    if (rawRows.length > FORM_LIMITS.tableRows) {
      throw new Error(`表格最多 ${FORM_LIMITS.tableRows} 行，收到 ${rawRows.length} 行`);
    }
    const rows = rawRows.map((r, i) => {
      if (!Array.isArray(r)) throw new Error(`第 ${i + 1} 行格式不对`);
      return head.map((_, k) => text(r[k] ?? '', `第 ${i + 1} 行第 ${k + 1} 列`, FORM_LIMITS.cellLen));
    });
    const rawAlign = Array.isArray(f.align) ? f.align : [];
    const align: TableAlign[] = head.map((_, k) => {
      const v = String(rawAlign[k] ?? 'left');
      return (v === 'center' || v === 'right' ? v : 'left') as TableAlign;
    });
    return { kind: 'table', head, rows, align };
  }

  if (kind === 'deflist') {
    const rawItems = f.items;
    if (!Array.isArray(rawItems) || !rawItems.length) throw new Error('定义列表至少要有一项');
    if (rawItems.length > FORM_LIMITS.defItems) {
      throw new Error(`定义列表最多 ${FORM_LIMITS.defItems} 项，收到 ${rawItems.length} 项`);
    }
    const items = rawItems.map((it, i) => {
      if (!it || typeof it !== 'object') throw new Error(`第 ${i + 1} 项格式不对`);
      const o = it as Record<string, unknown>;
      const term = text(o.term ?? '', `第 ${i + 1} 个术语`, FORM_LIMITS.defLen);
      const def = text(o.def ?? '', `第 ${i + 1} 条定义`, FORM_LIMITS.defLen);
      if (!term) throw new Error(`第 ${i + 1} 个术语不能为空`);
      if (term.startsWith(':')) throw new Error(`第 ${i + 1} 个术语不能以 : 开头`);
      if (hasFenceBreaker(term)) throw new Error(`第 ${i + 1} 个术语不能以 ::: 或代码围栏开头`);
      if (!def) throw new Error(`第 ${i + 1} 条定义不能为空`);
      return { term, def };
    });
    return { kind: 'deflist', items };
  }

  if (kind === 'footnotes') {
    const rawItems = f.items;
    if (!Array.isArray(rawItems) || !rawItems.length) throw new Error('脚注至少要有一条');
    if (rawItems.length > FORM_LIMITS.footItems) {
      throw new Error(`脚注最多 ${FORM_LIMITS.footItems} 条，收到 ${rawItems.length} 条`);
    }
    const seen = new Set<string>();
    const items = rawItems.map((it, i) => {
      if (!it || typeof it !== 'object') throw new Error(`第 ${i + 1} 条脚注格式不对`);
      const o = it as Record<string, unknown>;
      const id = text(o.id ?? '', `第 ${i + 1} 条脚注编号`, 40);
      if (!FOOTNOTE_ID_RE.test(id)) throw new Error(`第 ${i + 1} 条脚注编号不合法：${id}（1–40 个字符，不能含空格或 ]，支持中文）`);
      if (seen.has(id)) throw new Error(`脚注编号重复：${id}`);
      seen.add(id);
      const body = text(o.text ?? '', `脚注 ${id} 的内容`, FORM_LIMITS.footText);
      if (!body) throw new Error(`脚注 ${id} 的内容不能为空`);
      return { id, text: body };
    });
    return { kind: 'footnotes', items };
  }

  throw new Error(`未知表单类型：${kind}`);
}

// ---- 写回：只替换该块的行区间 ----

/** 块的类型 → 它应使用的表单 kind（不匹配直接报错，不猜） */
export function formKindOf(block: Block): FormKind | null {
  if (block.type === 'image') return 'image';
  if (block.type === 'directive') return block.directive ? block.directive.kind : null;
  if (block.type === 'chart') return 'chart';
  if (block.type === 'table') return 'table';
  if (block.type === 'deflist') return 'deflist';
  if (block.type === 'footnotes') return 'footnotes';
  return null;
}

export function applyForm(markdown: string, block: Block, form: BlockForm): { markdown: string; warnings?: string[] } {
  if (!block.src) throw new Error('这一块没有源码位置信息，无法写回');
  const expect = formKindOf(block);
  if (!expect) throw new Error(`这种块没有表单：${block.type}`);
  if (expect !== form.kind) throw new Error(`表单类型与块不匹配：块是 ${expect}，表单是 ${form.kind}`);

  // v3.0 图片路径可改：表单是源码投影，换图必须能改 src（旧版只读，图片块根本没法换图）。
  // 路径安全不在这里判：渲染期 resolveImages 会按工作根/内置只读根重新校验，越界照样拒绝。
  const safe: BlockForm =
    form.kind === 'image' && !form.src && block.image ? { ...form, src: block.image.src } : form;

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const depth = block.quoteDepth || 0;

  // A1：脚注走专用无损回写路径。
  // 旧版用单个 at:{start,end} 整块覆盖，顶部 [^1] 与文末 [^2] 之间的正文会被整段删掉。
  // 现在按每条 note.src 倒序原地替换/删除，新增脚注追加到最后一条定义之后，绝不触碰正文行。
  if (form.kind === 'footnotes') {
    const existing = block.footnotes || [];
    if (!existing.length || existing.some((n) => !n.src)) {
      throw new Error('脚注块缺少逐条源码位置，无法安全写回（请重新打开文档）');
    }
    for (const n of existing) {
      const r = n.src!;
      if (r.start < 0 || r.end >= lines.length || r.start > r.end) {
        throw new Error(`脚注定义源码位置越界：${n.id}（${r.start}-${r.end} / 共 ${lines.length} 行）`);
      }
    }
    const defRows = new Set<number>();
    for (const n of existing) for (let i = n.src!.start; i <= n.src!.end; i++) defRows.add(i);
    // 正文快照：剔除全部脚注定义行后，写回前后必须逐字节相等
    const bodyBefore = lines.filter((_, i) => !defRows.has(i));

    const byId = new Map(existing.map((n) => [n.id, n]));
    const newById = new Map(form.items.map((it) => [it.id, it]));
    const edits: { start: number; end: number; text: string[] }[] = existing.map((n) => ({
      start: n.src!.start,
      end: n.src!.end,
      text: newById.has(n.id) ? [addQuote(`[^${n.id}]: ${newById.get(n.id)!.text}`, depth)] : [],
    }));
    const added = form.items.filter((it) => !byId.has(it.id))
      .map((it) => addQuote(`[^${it.id}]: ${it.text}`, depth));
    if (added.length) {
      const last = existing[existing.length - 1].src!;
      edits.push({ start: last.end + 1, end: last.end, text: added });
    }
    // 倒序应用，行号不漂移；同起点时先处理插入（起点更大）
    edits.sort((a, b) => b.start - a.start || b.end - a.end);
    const out = lines.slice();
    const keep = lines.map((_, i) => !defRows.has(i));
    for (const e of edits) {
      out.splice(e.start, e.end - e.start + 1, ...e.text);
      keep.splice(e.start, e.end - e.start + 1, ...e.text.map(() => false));
    }
    const bodyAfter = out.filter((_, i) => keep[i]);
    if (bodyBefore.join('\n') !== bodyAfter.join('\n')) {
      throw new Error('脚注写回会影响正文内容，已拒绝本次保存（请重新打开脚注表单）');
    }
    const bodyText = bodyAfter.join('\n');
    const orphans = existing
      .map((n) => n.id)
      .filter((id) => !newById.has(id) && bodyText.includes(`[^${id}]`));
    return {
      markdown: out.join('\n'),
      ...(orphans.length ? { warnings: [`正文仍引用已删除或重命名的脚注：${orphans.map((id) => `[^${id}]`).join('、')}`] } : {}),
    };
  }

  const { start, end } = block.src;
  if (start < 0 || end >= lines.length || start > end) {
    throw new Error(`源码位置越界：${start}-${end} / 共 ${lines.length} 行`);
  }
  const next = renderFormSource(safe).map((l) => addQuote(l, depth));
  return { markdown: [...lines.slice(0, start), ...next, ...lines.slice(end + 1)].join('\n') };
}
