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
  const values: Record<string, string> = {};
  const order: string[] = [];
  if (!range) return { values, order, hasBlock: false };
  for (let i = 1; i < range.end; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const m = raw.match(/^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/);
    if (!m) continue;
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

/** 需要引号的情形：首尾空格（trim 已去）、以引号开头/结尾、等于 ---（会截断块） */
function quoteValue(v: string): string {
  if (v === '---') throw new Error('值不能是 ---（会截断 frontmatter 块）');
  if (/^["']|["']$/.test(v)) {
    if (!v.includes('"')) return '"' + v + '"';
    if (!v.includes("'")) return "'" + v + "'";
    throw new Error('该值同时含单引号与双引号，无法写入 frontmatter');
  }
  return v;
}

/**
 * 把 values 写回 markdown 头部。
 * - 只保留非空值；键序：原顺序在前，新键按传入顺序追加
 * - 与现有内容完全一致时返回原串（逐字节不变）
 */
export function writeFrontmatter(markdown: string, values: Record<string, unknown>): {
  markdown: string;
  changed: boolean;
  diagnostics: Diagnostic[];
} {
  const src = markdown.replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const cur = readFrontmatter(src);

  const next: Record<string, string> = {};
  const nextOrder: string[] = [];
  for (const k of Object.keys(values || {})) {
    if (!FM_KEY_RE.test(k)) throw new Error(`字段名不合法：${k}（只能字母/数字/下划线/点/连字符，且以字母或下划线开头）`);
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

  const rows: string[] = [];
  const emitted = new Set<string>();
  for (const k of cur.order) {
    if (next[k] === undefined) continue;
    rows.push(`${k}: ${quoteValue(next[k])}`);
    emitted.add(k);
  }
  for (const k of nextOrder) {
    if (emitted.has(k)) continue;
    rows.push(`${k}: ${quoteValue(next[k])}`);
  }

  if (!rows.length) {
    if (!cur.hasBlock) return { markdown: src, changed: false, diagnostics: [] };
    // 删掉整块：连同块后紧跟的空行一起去掉，避免头部堆空行
    const range = frontmatterRange(lines)!;
    let end = range.end;
    if (end + 1 < lines.length && lines[end + 1].trim() === '') end++;
    const out = [...lines.slice(0, range.start), ...lines.slice(end + 1)].join('\n');
    return { markdown: out, changed: true, diagnostics: [] };
  }

  const block = ['---', ...rows, '---'];
  if (cur.hasBlock) {
    const range = frontmatterRange(lines)!;
    const out = [...block, ...lines.slice(range.end + 1)].join('\n');
    return { markdown: out, changed: true, diagnostics: [] };
  }
  // 无块：插到最前，正文之间留一个空行
  const body = lines.join('\n');
  const out = [...block, '', ...(body ? [body] : [])].join('\n');
  return { markdown: out, changed: true, diagnostics: [] };
}
