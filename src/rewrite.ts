// 回写保真：token 级 diff（v1.4b §26.3）
//
// 修的是一个"看起来成功"的 bug：
//   原文  : 这一段有**加粗**和[链接](https://x.com)，还有个`code`。
//   回写后: 这一段有加粗和链接，还有个code。
// 原因在 patchBlock 走 htmlToPlain(block.text) —— block.text 是**已转行内 HTML**，
// 剥成纯文本再整块重写，标记自然全丢。用户只是改了个错字，格式却被洗掉了。
//
// 正确做法不是"把 HTML 反序列化回 Markdown"（那必然有损），而是**不重序列化**：
// 从 md 原文切出 token 序列，只在改动落点所在的 token 内替换文本，标记原样不动。
//
// 诚实的边界（§26.3 第 6 条）：跨标记编辑（把"加粗"两个字拖进链接文字里）
// 无法用文本 diff 表达。这种情况整块重写，并**明确告警**——宁可说"已整段重写"，
// 也不静默毁掉格式。
import { Block, TableSpec } from './types';
import { htmlToPlain } from './inline';
import { formatImageFrameArgs } from './design/image-frame';

// ===== 块 → Markdown（按语义重写时用；也是保真路径的兜底）=====

// 表格回写：按**显示宽度**对齐（中文算 2 列），这样等宽字体下竖线才是齐的
function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  }
  return w;
}

function tableToMarkdown(head: string[], rows: string[][]): string[] {
  const width = head.map((h, k) =>
    Math.max(3, displayWidth(h), ...rows.map((r) => displayWidth(r[k] ?? ''))));
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - displayWidth(s)));
  const line = (cells: string[]) => `| ${head.map((_, k) => pad(cells[k] ?? '', width[k])).join(' | ')} |`;
  return [line(head), `| ${width.map((w) => '-'.repeat(w)).join(' | ')} |`, ...rows.map(line)];
}

// 把块内容还原成 Markdown 语法
export function blockToMarkdown(block: Block, text: string): string[] {
  switch (block.type) {
    case 'heading': {
      const level = '#'.repeat(block.level || 1);
      return [`${level} ${text}`];
    }
    case 'quote':
      // 引用里的多个段落必须用 ">" 空行隔开，否则回写后会被粘成一段
      return text
        .split('\n')
        .map((l) => (l.trim() === '' ? '>' : `> ${l}`));
    case 'code':
      return ['```' + (block.lang || ''), ...text.split('\n'), '```'];
    case 'list': {
      const items = text.split('\n').filter((l) => l.trim() !== '' && l.trim() !== '-');
      const counters: number[] = [];
      return items.map((it, i) => {
        // 回写保留嵌套：行首的缩进由原文的空格反映，这里按 2 空格还原一层
        const lead = (it.match(/^\s*/) || [''])[0].length;
        const depth = Math.floor(lead / 2);
        const body = it.trim();
        const treeItem = block.listTree?.[i];
        const hasBox = /^\[[ xX]\]\s+/.test(body);
        const boxPrefix = !hasBox && treeItem?.checked !== undefined
          ? (treeItem.checked ? '[x] ' : '[ ] ')
          : '';
        if (block.ordered) {
          counters.length = depth + 1;
          const start = depth === 0 && counters[depth] === undefined ? (block.listStart || 1) : undefined;
          counters[depth] = start !== undefined ? start : (counters[depth] || 0) + 1;
          return `${'  '.repeat(depth)}${counters[depth]}. ${boxPrefix}${body}`;
        }
        return `${'  '.repeat(depth)}- ${boxPrefix}${body}`;
      });
    }
    case 'table': {
      const t = block.table;
      if (!t) return text.split('\n');
      const rows = text
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => splitTableCellsRaw(l).map((c) => c.trim()));
      return tableToMarkdown(rows[0] || t.head, rows.slice(1).length ? rows.slice(1) : t.rows);
    }
    case 'image': {
      const t = text.trim();
      if (/^!\[.*\]\(/.test(t)) return [t];
      if (!block.image) return [text];
      const alt = t || block.image.alt;
      const src = block.image.src;
      const target = /[\s)]/.test(src) && !/^<.*>$/.test(src) ? `<${src}>` : src;
      const args = block.image.frame ? formatImageFrameArgs(block.image.frame) : '';
      return [`![${alt}](${target})${args ? `{${args}}` : ''}`];
    }
    case 'chart': {
      const t = text.trim();
      if (/^\s*(`{3,}|~{3,})/.test(text)) return text.split('\n');
      const chartType = block.chart?.type || 'bar';
      return ['```chart ' + chartType, ...text.split('\n'), '```'];
    }
    case 'deflist': {
      // `术语` 换行 `: 定义`，同一术语的多条定义各占一行
      const out: string[] = [];
      let last: string | null = null;
      for (const it of block.defList || []) {
        if (it.term !== last) { out.push(it.term); last = it.term; }
        out.push(`: ${it.def}`);
      }
      return out;
    }
    case 'footnotes':
      return (block.footnotes || []).map((n) => `[^${n.id}]: ${n.text}`);
    case 'divider':
      return ['---'];
    case 'page-break':
      return [':::page'];
    case 'directive': {
      const d = block.directive!;
      const fence = `:::${d.kind}${d.value ? ' ' + d.value : ''}`;
      if (d.kind === 'steps') return [fence, ...text.split('\n').filter(Boolean), ':::'];
      // stat 的补充行原样带回，改说明句不会顺手删掉来源
      if (d.kind === 'stat') return [fence, ...text.split('\n').filter(Boolean), ...(d.note ? [d.note] : []), ':::'];
      return [fence, ...text.split('\n'), ':::'];
    }
    default:
      return text.split('\n');
  }
}

// ===== token 化 =====

export interface RewriteResult {
  markdown: string;
  /** true = 改动跨越了行内标记，整块按语义重写（格式可能被规范化） */
  rewritten: boolean;
  warning?: string;
}

interface Tok {
  kind: 'T' | 'M';
  s: string;
}

// 行内标记：长的排前面（`***` 不能被 `*` 先吃掉）
const MARKERS = ['***', '**', '*', '___', '__', '_', '~~', '==', '`', '~', '^'];

/** 行首块级标记（标题井号、列表符号、有序序号、引用尖括号、缩进代码） */
const LINE_MARK = /^( {0,3}(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>\s?| {4}))/;

/** 按未转义 `|` 切分表格行（保留首尾原始空格；剔除可选的首尾边框竖线） */
function splitTableRawWithBounds(line: string): { parts: string[]; headEmpty: boolean; tailEmpty: boolean } {
  const parts: string[] = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      cur += '\\|';
      i++;
      continue;
    }
    if (line[i] === '|') {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += line[i];
  }
  parts.push(cur);
  const headEmpty = parts.length > 1 && parts[0].trim() === '';
  const tailEmpty = parts.length > 1 && parts[parts.length - 1].trim() === '';
  return { parts, headEmpty, tailEmpty };
}

function splitTableCellsRaw(line: string): string[] {
  const { parts, headEmpty, tailEmpty } = splitTableRawWithBounds(line);
  return parts.slice(headEmpty ? 1 : 0, tailEmpty ? -1 : parts.length);
}

/** 平衡括号查找闭合字符（跳过反斜杠转义） */
function findBalanced(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === open) depth++;
    else if (s[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const INLINE_HTML_TAG_RE = /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>/;

function tokenizeInline(line: string, toks: Tok[]): void {
  const push = (kind: 'T' | 'M', s: string) => {
    if (!s) return;
    const last = toks[toks.length - 1];
    if (last && last.kind === 'T' && kind === 'T') last.s += s;
    else toks.push({ kind, s });
  };
  let i = 0;
  let buf = '';
  while (i < line.length) {
    const ch = line[i];
    // 行内代码：配对反引号内不解释 * / _ / | / < / [
    if (ch === '`') {
      let tickLen = 0;
      while (line[i + tickLen] === '`') tickLen++;
      const fence = '`'.repeat(tickLen);
      let close = line.indexOf(fence, i + tickLen);
      while (close >= 0) {
        if (line[close - 1] !== '`' && line[close + tickLen] !== '`') break;
        close = line.indexOf(fence, close + 1);
      }
      if (close > i + tickLen) {
        push('T', buf); buf = '';
        push('M', fence);
        push('T', line.slice(i + tickLen, close));
        push('M', fence);
        i = close + tickLen;
        continue;
      }
    }
    // 链接：[文字](url) —— 平衡括号匹配，内部仅走 tokenizeInline（不误触发 LINE_MARK）
    if (ch === '[') {
      const close = findBalanced(line, i + 1, '[', ']');
      if (close > 0 && line[close + 1] === '(') {
        const end = findBalanced(line, close + 2, '(', ')');
        if (end > 0) {
          push('T', buf); buf = '';
          push('M', '[');
          tokenizeInline(line.slice(i + 1, close), toks);
          push('M', line.slice(close, end + 1));
          i = end + 1;
          continue;
        }
      }
    }
    // 行内 HTML 标签（<sup> 等）：只匹配合法标签形态，避免把 `a < b && c > d` 当标签
    if (ch === '<') {
      const tag = line.slice(i).match(INLINE_HTML_TAG_RE);
      if (tag) {
        push('T', buf); buf = '';
        push('M', tag[0]);
        i += tag[0].length;
        continue;
      }
    }
    let matched = '';
    for (const m of MARKERS) if (line.startsWith(m, i)) { matched = m; break; }
    if (matched) {
      push('T', buf); buf = '';
      push('M', matched);
      i += matched.length;
      continue;
    }
    // 表格竖线：转义 `\|` 视为正文；裸 `|` 才是结构分隔符
    if (ch === '\\' && line[i + 1] === '|') {
      buf += '\\|';
      i += 2;
      continue;
    }
    if (ch === '|') {
      push('T', buf); buf = '';
      push('M', '|');
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  push('T', buf);
}

/**
 * 把一行源码切成 T/M 序列。
 *
 * 判据只有一个：**M 是"不能动的语法"，T 是"用户可以改的字"**。
 * 所以 `[` `](url)` `<sup>` 都算 M —— 它们的字符不是内容。
 */
function tokenizeLine(line: string): Tok[] {
  const toks: Tok[] = [];
  const lead = line.match(LINE_MARK);
  if (lead && lead[1]) {
    toks.push({ kind: 'M', s: lead[1] });
    line = line.slice(lead[1].length);
  }
  tokenizeInline(line, toks);
  return toks;
}

/** 一行源码里"可编辑的纯文本"：所有 T 拼起来 */
function plainOf(toks: Tok[]): string {
  return toks.filter((t) => t.kind === 'T').map((t) => t.s).join('');
}

const isHighSurrogate = (c: number) => c >= 0xD800 && c <= 0xDBFF;
const isLowSurrogate = (c: number) => c >= 0xDC00 && c <= 0xDFFF;

/**
 * 字符级定位：剥公共前缀与公共后缀（保护 UTF-16 代理对不被截断）。
 */
function diffRange(a: string, b: string): { from: number; to: number; insert: string } {
  let p = 0;
  const min = Math.min(a.length, b.length);
  while (p < min && a[p] === b[p]) p++;
  if (p > 0 && isLowSurrogate(a.charCodeAt(p)) && isHighSurrogate(a.charCodeAt(p - 1))) p--;
  let s = 0;
  while (s < min - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  if (s > 0 && isHighSurrogate(a.charCodeAt(a.length - s - 1)) && isLowSurrogate(a.charCodeAt(a.length - s))) s--;
  return { from: p, to: a.length - s, insert: b.slice(p, b.length - s) };
}

/** 空白归一：只用来判断"用户其实没改内容"，避免因换行表示差异重写整块 */
function normWs(s: string): string {
  return s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/**
 * 在一行源码里做一次保真替换。
 * 返回 null 表示"这一行没法在原地改"（跨标记 / 文本对不上），由调用方退化。
 */
function editLine(srcLine: string, plain: string, next: string): string | null {
  if (plain === next) return srcLine;
  const toks = tokenizeLine(srcLine);
  if (plainOf(toks) !== plain) return null;
  const idx: number[] = [];
  const offset: number[] = [];
  let pos = 0;
  toks.forEach((t, k) => {
    if (t.kind !== 'T') return;
    idx.push(k);
    offset.push(pos);
    pos += t.s.length;
  });
  const { from, to, insert } = diffRange(plain, next);
  // 定位改动区间的两端各落在哪个 T token 上
  let sTok = -1;
  let eTok = -1;
  for (let j = 0; j < idx.length; j++) {
    const len = toks[idx[j]].s.length;
    // 注意是 `<` 不是 `<=`：插入点正好落在 token 边界上时，归**后**一个 token。
    // 用 `<=` 会把它算到前一个 token 的末尾，于是"在「重要」前插一个「很」"变成
    // "把「重」换成「很」"—— 一个字被吃掉，而且看起来还挺像那么回事。
    if (sTok < 0 && (j === idx.length - 1 || from < offset[j] + len)) sTok = idx[j];
    if (from !== to && to > offset[j] && to <= offset[j] + len) eTok = idx[j];
  }
  if (sTok < 0) return null;
  // 纯插入（from === to）没有"结束字符"，两端就是同一个 token
  if (from === to) eTok = sTok;
  if (eTok < 0) eTok = sTok;
  if (sTok !== eTok) return null;          // 跨标记：无法在文本层表达
  const j = idx.indexOf(sTok);
  const localFrom = from - offset[j];
  const localTo = to - offset[j];
  const tok = toks[sTok];
  if (localFrom < 0 || localTo > tok.s.length) return null;
  tok.s = tok.s.slice(0, localFrom) + insert + tok.s.slice(localTo);
  return toks.map((t) => t.s).join('');
}

/** 剥/补 n 层 `> ` 前缀（回写时原样补回） */
export function stripQuote(line: string, depth: number): string {
  let s = line;
  for (let k = 0; k < depth; k++) s = s.replace(/^ {0,3}>\s?/, '');
  return s;
}

export function addQuote(line: string, depth: number): string {
  if (!depth) return line;
  return line.trim() === '' ? '>'.repeat(depth) : `${'> '.repeat(depth)}${line}`;
}

const TABLE_SEP = /^\s*\|?[\s:|-]+\|?\s*$/;
const isSep = (l: string) => TABLE_SEP.test(l) && l.includes('-');

/** 按显示宽度把表格重新对齐：保真改了内容之后，分隔行与空格也得跟上 */
function realignTable(rawLines: string[], align: ('left' | 'center' | 'right')[] = []): string[] {
  const cellsOf = (l: string): string[] => splitTableCellsRaw(l).map((c) => c.trim());
  const dataRows = rawLines.filter((l) => l.trim() !== '' && !isSep(l));
  if (!dataRows.length) return rawLines;
  const grid = dataRows.map(cellsOf);
  const cols = Math.max(...grid.map((r) => r.length));
  const w = Array.from({ length: cols }, (_, k) => Math.max(3, ...grid.map((r) => displayWidth(r[k] ?? ''))));
  const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - displayWidth(s)));
  const line = (cells: string[]) => `| ${Array.from({ length: cols }, (_, k) => pad(cells[k] ?? '', w[k])).join(' | ')} |`;
  // 分隔行按原来的对齐方式重建（align 来自 IR，比从 `:` 猜更可靠）
  const sep = `| ${w.map((width, k) => {
    const a = align[k] || 'left';
    if (a === 'center') return `:${'-'.repeat(Math.max(3, width - 2))}:`;
    if (a === 'right') return `${'-'.repeat(Math.max(3, width - 1))}:`;
    return '-'.repeat(Math.max(3, width));
  }).join(' | ')} |`;
  return [line(grid[0]), sep, ...grid.slice(1).map(line)];
}

interface LineEdit { k: number; next: string }

/**
 * 逐行保真替换（段落 / 标题 / 引用 / 列表 / 表格共用一套）。
 *
 * 行数必须一致：增删段落或列表项属于**结构编辑**，文本 diff 表达不了，
 * 那种情况直接重写更诚实，也更快。
 */
function editLines(rawLines: string[], plainLines: string[], targetLines: string[], isTable: boolean): LineEdit[] | null {
  if (plainLines.length !== targetLines.length) return null;
  const edits: LineEdit[] = [];
  // 表格的源码里有分隔行，它不对应任何 plain 行 —— 先剔掉再一一对应
  const srcIdx = rawLines.map((l, k) => (isTable && isSep(l) ? -1 : k)).filter((k) => k >= 0);
  if (srcIdx.length !== plainLines.length) return null;

  for (let n = 0; n < plainLines.length; n++) {
    const k = srcIdx[n];
    const src = rawLines[k];
    const plain = plainLines[n];
    const target = targetLines[n];
    if (plain === target) continue;

    if (isTable) {
      // 单元格逐个改：整行 diff 会被 `|` 和空格干扰（兼容转义 `\|`）
      const { parts: cells, headEmpty, tailEmpty } = splitTableRawWithBounds(src);
      const plainCells = splitTableCellsRaw(plain).map((c) => c.trim());
      const targetCells = splitTableCellsRaw(target).map((c) => c.trim());
      if (plainCells.length !== targetCells.length) return null;
      const base = cells.length - (headEmpty ? 1 : 0) - (tailEmpty ? 1 : 0);
      if (base !== plainCells.length) return null;
      const nextCells = cells.slice();
      let ci = 0;
      for (let c = 0; c < cells.length; c++) {
        if (c === 0 && headEmpty) continue;
        if (c === cells.length - 1 && tailEmpty) continue;
        // 单元格源码带竖线对齐用的首尾空格，而 plainCells 是 trim 过的 ——
        // 必须先 trim 再比，否则 `' 87% ' !== '87%'`，每个单元格都会被判成"对不上"
        const edited = editLine(cells[c].trim(), plainCells[ci], targetCells[ci]);
        if (edited === null) return null;
        // 保留原来的首尾空格（竖线对齐靠它）
        const leadSp = cells[c].match(/^\s*/)![0];
        const trailSp = cells[c].match(/\s*$/)![0];
        nextCells[c] = leadSp + edited.trim() + trailSp;
        ci++;
      }
      edits.push({ k, next: nextCells.join('|') });
      continue;
    }

    const leadPlain = plain.match(/^\s*/)![0];
    const leadTarget = target.match(/^\s*/)![0];
    // 缩进变了 = 层级变了，那属于结构编辑
    if (leadPlain !== leadTarget) return null;
    // 缩进在源码里属于行首标记（M），不在"可编辑文本"里 —— 比较时要先剥掉，
    // 否则 `'  二级甲' !== '二级甲'`，列表项永远改不动
    const edited = editLine(src, plain.slice(leadPlain.length), target.slice(leadTarget.length));
    if (edited === null) return null;
    edits.push({ k, next: edited });
  }
  return edits;
}

/**
 * 编辑一个块，尽量保留原有标记。
 *
 * 返回 rewritten:true 时调用方**必须**告警 —— 那是"格式被规范化"的信号，
 * 沉默地重写会让用户下次发现"我只改了一个字，整段却变了"。
 */
export function rewriteBlock(markdown: string, block: Block, newText: string): RewriteResult {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const target = String(newText).replace(/\r\n/g, '\n');

  // 没有源码位置：只能按语义重写，并说清楚
  if (!block.src) {
    return {
      markdown: blockToMarkdown(block, target).join('\n'),
      rewritten: true,
      warning: '这一块没有源码位置信息，只能按语义重写',
    };
  }
  const { start, end } = block.src;
  if (start < 0 || end >= lines.length || start > end) {
    throw new Error(`源码位置越界：${start}-${end} / 共 ${lines.length} 行`);
  }
  const depth = block.quoteDepth || 0;
  const rawLines = lines.slice(start, end + 1).map((l) => stripQuote(l, depth));

  const rewrite = (warning?: string): RewriteResult => ({
    markdown: [
      ...lines.slice(0, start),
      ...blockToMarkdown(block, target).map((l) => addQuote(l, depth)),
      ...lines.slice(end + 1),
    ].join('\n'),
    rewritten: true,
    ...(warning ? { warning } : {}),
  });

  // 代码块 / 指令块 / 图片 / 图表 / 分隔线：内容就是源码本身，
  // 按语义重写等于正确还原，不算"丢格式"
  if (block.type === 'code' || block.type === 'directive' || block.type === 'image'
      || block.type === 'chart' || block.type === 'divider') {
    return {
      markdown: [
        ...lines.slice(0, start),
        ...blockToMarkdown(block, target).map((l) => addQuote(l, depth)),
        ...lines.slice(end + 1),
      ].join('\n'),
      rewritten: false,
    };
  }
  if (block.children?.length) return rewrite('这一块是引用容器，只能整段重写');

  // 编辑器里看到的纯文本（与 Studio 的大纲、编辑框完全一致）
  const plain = block.type === 'list'
    ? (block.listTree?.length
      ? block.listTree.map((it) => `${'  '.repeat(it.depth)}${htmlToPlain(it.text)}`).join('\n')
      : (block.items || []).map((it) => htmlToPlain(it)).join('\n'))
    : block.type === 'table' && block.table
      ? [block.table.head, ...block.table.rows].map((r) => r.map((c) => htmlToPlain(c).replace(/\|/g, '\\|')).join(' | ')).join('\n')
      : htmlToPlain(block.text);

  // 用户其实没改内容（编辑器展示与源码的空白表示不同）→ 一个字节都别动
  if (normWs(plain) === normWs(target)) return { markdown, rewritten: false };

  const edits = editLines(rawLines, plain.split('\n'), target.split('\n'), block.type === 'table');
  if (!edits) {
    return rewrite(
      block.type === 'table'
        ? '表格的行列数变了（或单元格里有跨标记改动），已整块重排'
        : '这次改动跨了行或跨了行内标记（例如把词从粗体拖进链接），已整段重写',
    );
  }
  let nextRaw = rawLines.slice();
  for (const e of edits) nextRaw[e.k] = e.next;
  // 表格改完内容还要重排：分隔行的宽度必须跟着内容走，否则等宽字体下竖线是歪的
  if (block.type === 'table' && block.table) nextRaw = realignTable(nextRaw, block.table.align);
  return {
    markdown: [...lines.slice(0, start), ...nextRaw.map((l) => addQuote(l, depth)), ...lines.slice(end + 1)].join('\n'),
    rewritten: false,
  };
}

/** 内部工具导出：供测试直接验证 token 切分（不参与公开 API 的稳定性承诺） */
export const __internals = { tokenizeLine, plainOf, editLine, diffRange, normWs };
