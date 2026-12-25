// 文档属性（frontmatter）表单（v2.7）—— 写回的单一真源
//
// 语法是纯规则子集（parser.extractFrontmatter）：首行 `---` 到下一个 `---`，
// 单行 `key: value`，支持成对单/双引号，不引入 YAML 库。
// 铁律：值未变时返回原串（零字节变化）；无块且无值时不插入；非法值明确报错。
import { Diagnostic } from './types';

export interface FmField {
  key: string;
  label: string;
  hint: string;
}

/** 已知键：与 document-chrome.ts 的绑定一一对应（面板优先展示，顺序固定） */
export const FM_KNOWN_KEYS: FmField[] = [
  { key: 'title', label: '标题', hint: '文档标题（未写标题块时用它）' },
  { key: 'date', label: '日期', hint: '供 {date} 模板变量使用' },
  { key: 'badge', label: '封面标识', hint: '封面角标，如 第 12 期' },
  { key: 'series', label: '系列', hint: '页眉左：系列名' },
  { key: 'chapter', label: '章节', hint: '页眉左：章节名' },
  { key: 'season', label: '辑次', hint: '页眉左：辑次/季度' },
  { key: 'footer', label: '页脚', hint: '页脚左侧文案，支持 {title} 等变量' },
  { key: 'prev', label: '上篇', hint: '章节导航：上篇' },
  { key: 'next', label: '下篇', hint: '章节导航：下篇' },
];

export const FM_KEY_RE = /^[A-Za-z_][\w.-]*$/;
// A3：FM_KEY_RE 会放过 __proto__ / constructor / prototype，普通对象读写会污染原型链
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export function assertSafeFmKey(k: string): void {
  if (FORBIDDEN_KEYS.has(k)) throw new Error(`字段名不允许：${k}（会污染原型对象）`);
}
export const FM_VALUE_MAX = 300;

/** 定位头部 frontmatter 块（未闭合不算，避免误伤水平线） */
export function frontmatterRange(lines: string[]): { start: number; end: number } | null {
  if (!lines.length || lines[0].trim() !== '---') return null;
  for (let i = 1; i < lines.length; i++) {
    if (/^\s*---\s*$/.test(lines[i])) return { start: 0, end: i };
  }
  return null;
}

export function readFrontmatter(markdown: string): {
  values: Record<string, string>;
  order: string[];
  hasBlock: boolean;
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const range = frontmatterRange(lines);
  const values: Record<string, string> = Object.create(null);
  const order: string[] = [];
  if (!range) return { values, order, hasBlock: false };
  for (let i = 1; i < range.end; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const m = raw.match(/^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/);
    if (!m || FORBIDDEN_KEYS.has(m[1])) continue;
    // 空值键且后续非空行缩进或为 YAML 列表项 = 未知多行 YAML 块起始行
    if (!m[2].trim() && isMultilineStart(lines, i + 1)) continue;
    let val = m[2].trim();
    if (val.length >= 2 && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))) {
      val = val.slice(1, -1);
    }
    if (!Object.prototype.hasOwnProperty.call(values, m[1])) order.push(m[1]);
    values[m[1]] = val;
  }
  return { values, order, hasBlock: true };
}

function cleanValue(v: unknown, key: string): string {
  if (typeof v !== 'string') throw new Error(`「${key}」的值必须是文本`);
  const s = v.replace(/\r\n?/g, '\n');
  if (s.includes('\n')) throw new Error(`「${key}」不能换行（纯规则子集不支持多行值）`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s)) throw new Error(`「${key}」包含不可见控制字符`);
  const t = s.trim();
  if (t.length > FM_VALUE_MAX) throw new Error(`「${key}」过长：${t.length} 字，上限 ${FM_VALUE_MAX}`);
  return t;
}

function isMultilineStart(lines: string[], nextIdx: number): boolean {
  let j = nextIdx;
  while (j < lines.length && !lines[j].trim()) j++;
  const next = lines[j];
  return !!next && (/^\s+\S/.test(next) || /^-\s/.test(next));
}

/** 需要引号的情形：首尾引号、YAML 结构前缀(#/[/{)、含 ': ' 或等于 --- */
function quoteValue(v: string): string {
  if (v === '---') throw new Error('值不能是 ---（会截断 frontmatter 块）');
  if (/^["']|["']$/.test(v) || /^[#[{]/.test(v) || /:\s/.test(v)) {
    if (!v.includes('"')) return '"' + v + '"';
    if (!v.includes("'")) return "'" + v + "'";
    throw new Error('该值同时含单引号与双引号，无法写入 frontmatter');
  }
  return v;
}

/**
 * 把 values 写回 markdown 头部（B4 无损写回）：
 * - 原地替换匹配键值，保留原顺序、原引号与空格（值未变逐字节不动）
 * - `#` 注释行、空行与未知多行 YAML 块原封不动保留；仅删除显式清空的键
 * - 新键追加到块尾；无法安全保留的情形给 FM-WARN 诊断，不静默丢弃
 * - 值与键序完全一致时返回原串（逐字节不变）
 */
export function writeFrontmatter(markdown: string, values: Record<string, unknown>): {
  markdown: string;
  changed: boolean;
  diagnostics: Diagnostic[];
} {
  const src = markdown.replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const cur = readFrontmatter(src);

  const next: Record<string, string> = Object.create(null);
  const nextOrder: string[] = [];
  for (const k of Object.keys(values || {})) {
    if (!FM_KEY_RE.test(k)) throw new Error(`字段名不合法：${k}（只能字母/数字/下划线/点/连字符，且以字母或下划线开头）`);
    assertSafeFmKey(k);
    const v = cleanValue(values[k], k);
    if (v === '') continue; // 留空 = 删除该键
    next[k] = v;
    nextOrder.push(k);
  }

  // 与原值逐键比较（顺序也一致才算没变）
  const sameKeys = cur.order.filter((k) => next[k] !== undefined);
  const identical =
    sameKeys.length === Object.keys(next).length &&
    cur.order.length === nextOrder.length &&
    nextOrder.every((k, i) => cur.order[i] === k && cur.values[k] === next[k]);
  if (identical) return { markdown: src, changed: false, diagnostics: [] };

  if (!cur.hasBlock) {
    if (!nextOrder.length) return { markdown: src, changed: false, diagnostics: [] };
    const block = ['---', ...nextOrder.map((k) => `${k}: ${quoteValue(next[k])}`), '---'];
    const body = lines.join('\n');
    return { markdown: [...block, '', ...(body ? [body] : [])].join('\n'), changed: true, diagnostics: [] };
  }

  const range = frontmatterRange(lines)!;
  const rowRe = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/;
  const orig = lines.slice(range.start + 1, range.end);
  const diagnostics: Diagnostic[] = [];
  const kept: string[] = [];
  const emitted = new Set<string>();
  let unknownYaml = false;
  for (let i = 0; i < orig.length; i++) {
    const raw = orig[i];
    const m = raw.match(rowRe);
    // 空值键且下一行是缩进块 = 未知多行 YAML 的起始行（`nested:` + `  a: 1`）；
    // 整块原样保留，否则删掉起始行会让后续缩进行变成孤儿、破坏 YAML 结构。
    const multiStart = !!(m && !m[2].trim() && isMultilineStart(orig, i + 1));
    if (m && !FORBIDDEN_KEYS.has(m[1]) && !multiStart) {
      emitted.add(m[1]);
      if (next[m[1]] === undefined) continue; // 显式清空/未提交 = 删除该键
      // 值未变则原行不动（逐字节保住引号与空格）
      kept.push(cur.values[m[1]] === next[m[1]] ? raw : `${m[1]}: ${quoteValue(next[m[1]])}`);
      continue;
    }
    if (!raw.trim() || /^\s*#/.test(raw)) { kept.push(raw); continue; }
    unknownYaml = true;
    kept.push(raw); // 未知多行 YAML 块：原样保留，不静默丢弃
  }
  for (const k of nextOrder) {
    if (!emitted.has(k)) kept.push(`${k}: ${quoteValue(next[k])}`);
  }
  if (unknownYaml) {
    diagnostics.push({
      rule: 'FM-WARN', severity: 'warning', line: range.start + 1,
      message: 'frontmatter 含嵌套/多行 YAML：表单已原样保留这些行，但嵌套字段不参与模板变量渲染',
      suggestion: '模板变量只认单行 key: value；如需在正文使用请确保该键是顶层单行值',
      blocksExport: false,
    });
  }

  if (kept.every((l) => !l.trim())) {
    // 所有键清空且无注释/未知块 → 删掉整块，连同块后紧跟的空行
    let end = range.end;
    if (end + 1 < lines.length && lines[end + 1].trim() === '') end++;
    return { markdown: [...lines.slice(0, range.start), ...lines.slice(end + 1)].join('\n'), changed: true, diagnostics };
  }
  const out = [...lines.slice(0, range.start), '---', ...kept, '---', ...lines.slice(range.end + 1)].join('\n');
  return { markdown: out, changed: true, diagnostics };
}
