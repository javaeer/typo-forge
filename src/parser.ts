// ① 内容层：Markdown → ContentIR
//
// 这一层的顺序不是随手排的，是按 CommonMark 的块级优先级定的：
//   围栏代码 → 指令块 → 缩进代码 → ATX 标题 → Setext 标题 → 水平线
//   → 表格 → 引用 → 列表 → 段落
// 最容易踩的坑是 Setext 与水平线抢 "---"：前面有段落行时它是下划线，
// 前面是空行时它才是分隔线。顺序放反，`标题\n---` 就会被拆成「段落 + 分隔线」。
//
// 纯函数、无 IO，保证确定性。
import { ContentIR, Block, Directive, DirectiveKind, ListItem, TableSpec, TableAlign, Diagnostic, ImageAsset, FootNote, SourceRange } from './types';
import { parseChart } from './chart/parse';
import { parseImageFrameArgs } from './design/image-frame';
import { renderInline, joinSoftLines, hasHardBreak } from './inline';

const DIRECTIVES: DirectiveKind[] = ['stat', 'quote', 'steps'];

// v3.0 审计 A1：脚注 ID 与定义行正则的单一真源。
// 解析侧严格无前导空格（避免 4 空格缩进代码块里的 `[^1]:` 示例被当脚注）；
// 表单读侧兼容前导空格（历史源码投影）；写回统一无前导空格 —— 显式决策，不隐式放宽。
export const FOOTNOTE_ID_RE = /^[^\]\s]{1,40}$/;
export const FOOTNOTE_DEF_RE = /^\[\^([^\]\s]{1,40})\]:\s*(.*)$/;
export const FOOTNOTE_FORM_RE = /^\s*\[\^([^\]\s]{1,40})\]:\s*(.*)$/;

// 行首加粗标签保留换行（v2.4.2；v2.5.0 收窄为「标签行」规则）：
// 只认 `**标签**：…` 这种带冒号的 run-in 标签（1–24 字），且必须上一行整体是 **…**
// 或上一行也是同形标签行 —— 否则普通段落续行恰好以 **粗体** 开头会被误断行。
function boldLabelOf(s: string): string | null {
  const m = /^\s*(\*\*[^*\n]{1,24}\*\*)\s*[：:]/.exec(s);
  return m ? m[1] : null;
}
function isBoldOnlyLine(s: string): boolean {
  const t = s.trim().replace(/[：:]\s*$/, '');
  return /^\*\*(?=\S)[\s\S]*?\S\*\*$/.test(t);
}
function keepsBoldLineBreak(prev: string, next: string): boolean {
  if (isBoldOnlyLine(prev)) return true;
  return boldLabelOf(next) !== null && boldLabelOf(prev) !== null;
}

// 段落/引用内的多行拼装：硬换行（两空格/反斜杠）与加粗标签换行都用 <br> 占位，
// 其余行仍按 joinSoftLines 的「中文直连、拉丁补空格」拼。
function joinLinesWithBreaks(rawLines: string[], hard?: boolean[]): string {
  let text = '';
  for (let k = 0; k < rawLines.length; k++) {
    const cur = hard ? rawLines[k].replace(/( {2,}|\\)\s*$/, '') : rawLines[k];
    if (k === 0) { text = cur; continue; }
    const br = (hard ? hard[k - 1] : false) || keepsBoldLineBreak(rawLines[k - 1], cur);
    text = br
      ? `${text.replace(/\s+$/, '')}\u0000BR\u0000${cur.replace(/^\s+/, '')}`
      : joinSoftLines([text, cur]);
  }
  return text;
}

/**
 * 指令块：把「大数字 / 金句 / 步骤」这三类最常见的卡片叙事，从段落里救出来。
 * 写成段落时它们只能得到正文字号 —— 一个 87% 和一句"我们做得不错"排得一样大，
 * 等于把内容里最贵的信息压成了最平的版式。
 */
function buildDirective(kind: string, payload: string, raw: string[], line: number): Block {
  if (!DIRECTIVES.includes(kind as DirectiveKind)) {
    throw new Error(
      `未知指令块：:::${kind}（第 ${line} 行）\n` +
      `  支持三种：:::stat 87% / :::quote 署名 / :::steps`
    );
  }
  const body = raw.map((l) => l.trim());
  while (body.length && !body[0]) body.shift();
  while (body.length && !body[body.length - 1]) body.pop();

  const at = `（第 ${line} 行 :::${kind}）`;
  const base = { id: '', type: 'directive' as const };

  if (kind === 'stat') {
    if (!payload) throw new Error(`缺少数值${at}\n  写法：:::stat 87% 然后换行写一句说明`);
    const label = body[0] || '';
    if (!label) throw new Error(`缺少说明句${at}\n  数值 87% 后面必须跟一句「它说明什么」，否则只是个孤零零的数字`);
    const note = body.slice(1).filter(Boolean).join(' ');
    const d: Directive = { kind: 'stat', value: payload, label, note, items: [] };
    return { ...base, text: renderInline(label), directive: d };
  }

  if (kind === 'quote') {
    const text = body.join('\n');
    if (!text.trim()) throw new Error(`引文为空${at}\n  写法：:::quote 署名 然后换行写引文`);
    const d: Directive = { kind: 'quote', value: payload, label: '', note: '', items: [] };
    return { ...base, text: renderInline(text), directive: d };
  }

  // steps：逐行一步，行首的 1. / - / • 可有可无（序号由版式生成，不靠用户手打）
  const items = body.map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '')).filter(Boolean);
  if (!items.length) throw new Error(`步骤为空${at}\n  写法：每行写一步，行首的 1. 可省`);
  const d: Directive = { kind: 'steps', value: payload, label: '', note: '', items: items.map((t) => renderInline(t)) };
  return { ...base, text: '', directive: d };
}

// ===== 块级语法识别（全部集中在这里，避免顺序散落在主循环里）=====

const RE_FENCE = /^(\s{0,3})(`{3,}|~{3,})\s*([^`]*)$/;
const RE_ATX = /^ {0,3}(#{1,6})(\s+.*?)?\s*#*\s*$/;
const RE_HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const RE_SETEXT = /^ {0,3}(=+|-+)\s*$/;
const RE_QUOTE = /^ {0,3}>/;
const RE_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RE_TABLE_SEP = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const RE_IMAGE_BLOCK = /^\s*!\[([^\]]*)\]\(\s*(<[^>]+>|(?:[^()\\]|\\.|(?:\([^()]*\)))+?)(?:\s+"([^"]*)")?\s*\)\s*(?:\{([^}]*)\})?\s*$/;

function isTableStart(line: string, next: string | undefined): boolean {
  if (!next || !line.includes('|')) return false;
  if (!RE_TABLE_SEP.test(next) || !next.includes('-')) return false;
  // 表头列数必须与分隔行一致，否则只是碰巧带竖线的段落
  return splitRow(line).length === splitRow(next).length;
}

// 拆表格行：去掉首尾竖线后按未转义的 | 切分
function splitRow(line: string): string[] {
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

function parseTable(lines: string[], start: number): { spec: TableSpec; end: number } {
  const head = splitRow(lines[start]);
  const sep = splitRow(lines[start + 1]);
  const align: TableAlign[] = sep.map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    return left && right ? 'center' : right ? 'right' : 'left';
  });
  const rows: string[][] = [];
  let i = start + 2;
  while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
    if (/^\s*(#{1,6}\s|>|```|~~~|:::)/.test(lines[i])) break;
    const cells = splitRow(lines[i]);
    // 补齐/截断到表头列数：卡片上表格列数不齐比缺一格更难看
    const fixed = head.map((_, k) => cells[k] ?? '');
    rows.push(fixed.map((c) => renderInline(c)));
    i++;
  }
  return {
    spec: { head: head.map((c) => renderInline(c)), rows, align: head.map((_, k) => align[k] ?? 'left') },
    end: i - 1,
  };
}

interface ParsedList { tree: ListItem[]; ordered: boolean; end: number }

function parseList(lines: string[], start: number, inQuote: boolean): ParsedList {
  const tree: ListItem[] = [];
  const ordered = /^\s*\d{1,9}[.)]\s/.test(lines[start]);
  const indents: number[] = [];
  let i = start;
  let lastText = '';

  const flush = () => { if (lastText) tree[tree.length - 1].text = renderInline(lastText); };

  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(RE_ITEM);
    if (m && !RE_HR.test(line)) {
      flush(); // 先把上一项落库，否则「新项覆盖旧项」会静默丢内容
      const indent = m[1].replace(/\t/g, '    ').length;
      // 缩进栈：比栈顶深就是子级，浅就弹回对应层
      while (indents.length && indent < indents[indents.length - 1]) indents.pop();
      if (!indents.length || indent > indents[indents.length - 1]) indents.push(indent);

      let text = m[3];
      let checked: boolean | undefined;
      const task = text.match(/^\[([ xX])\]\s*(.*)$/);
      if (task) { checked = task[1].toLowerCase() === 'x'; text = task[2]; }

      tree.push({ text: '', depth: indents.length - 1, checked });
      lastText = text;
      i++;
      continue;
    }
    // 续行：缩进 ≥2 且非空、非新块 —— 拼回上一项（中文直连，拉丁补空格）
    const isCont = line.trim() !== '' && /^\s{2,}/.test(line) && !RE_ITEM.test(line);
    if (isCont && lastText) {
      flush();
      lastText = joinSoftLines([lastText, line]);
      i++;
      continue;
    }
    // 松散列表里的空行：后面还是列表项就继续，否则结束
    if (line.trim() === '') {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      if (j < lines.length && RE_ITEM.test(lines[j]) && !RE_HR.test(lines[j])) { i = j; continue; }
      break;
    }
    break;
  }
  flush();
  return { tree, ordered, end: i - 1 };
}

// ===== 引用（v1.2 §23）：剥前缀后递归回块级解析器 =====
//
// v1.1 之前这里只做三件事：剥 `>` → 按层级分段 → 拼成一段行内 HTML。
// 于是引用里的表格进去就变成 `| 甲 | 乙 | | --- | --- |` 一坨，且零警告。
//
// 改法（施工图 §23.2）：剥掉**一层**前缀，把剩下的行当普通 Markdown 递归解析。
// 只有引用内真的含块级元素时才产出 children；纯文本引用走老路径，
// 输出逐字节不变（这是第六次"默认路径字节不变"的守线）。

/** 引用内出现这些开头，就说明它不只是"一段话"了 */
function isBlockStartInQuote(line: string, next: string | undefined): boolean {
  if (/^ {0,3}>/.test(line)) return true;                       // 嵌套引用
  if (RE_FENCE.test(line)) return true;                          // 围栏代码（含 chart）
  if (/^:::\s*[A-Za-z]/.test(line.trim())) return true;          // 指令块
  if (/^\s*!\[[^\]]*\]\(\s*[^)\s]+/.test(line)) return true;     // 独占一行的图片
  if (/^( {4}|\t)\S/.test(line)) return true;                     // 缩进代码
  if (RE_ITEM.test(line) && !RE_HR.test(line)) return true;       // 列表
  if (isTableStart(line, next)) return true;                      // 表格
  return false;
}

const MAX_QUOTE_DEPTH = 6;

function parseQuote(
  lines: string[], start: number, id: () => string, depth: number, outerOffset = 0, diags?: Diagnostic[],
): { text: string; end: number; asList?: ParsedList; children?: Block[] } {
  const buf: { lvl: number; text: string; one: string }[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (RE_QUOTE.test(line)) {
      // 一次剥净全部层级，卡片上 `>>>` 的层级没有视觉出口，但文字不能带 &gt;（老路径用）
      const m = line.match(/^( {0,3}>\s?)+/);
      const lvl = m ? (m[0].match(/>/g) || []).length : 1;
      // 只剥一层：剩下的 `>` 留给递归去处理，嵌套层级才留得住（§23.4）
      buf.push({
        lvl,
        text: line.replace(/^( {0,3}>\s?)+/, ''),
        one: line.replace(/^ {0,3}>(?: |\t)?/, ''),
      });
      i++;
      continue;
    }
    // 惰性续行：引用段落里的裸文本行（CommonMark 允许）
    if (line.trim() !== '' && buf.length && !/^\s*(#{1,6}\s|```|~~~|:::|\|)/.test(line)) {
      buf.push({ lvl: buf[buf.length - 1].lvl, text: line, one: line });
      i++;
      continue;
    }
    break;
  }
  const end = i - 1;

  // 单层引用整段都是列表 → 按列表出；多层嵌套列表交给递归解析器保住层级
  const nonEmpty = buf.filter((l) => l.text.trim() !== '');
  const singleLevel = new Set(nonEmpty.map((l) => l.lvl)).size <= 1;
  if (singleLevel && nonEmpty.length && nonEmpty.every((l) => RE_ITEM.test(l.text))) {
    const plain = buf.map((l) => l.text);
    return { text: '', end, asList: parseList(plain, plain.findIndex((l) => RE_ITEM.test(l)), true) };
  }

  // 含块级元素 → 递归。超深度不再继续（坑 23-a），改按纯文本并把整个引用降级
  const stripped = buf.map((l) => l.one);
  const hasBlock = stripped.some((l, k) => isBlockStartInQuote(l, stripped[k + 1]));
  if (hasBlock) {
    if (depth >= MAX_QUOTE_DEPTH) {
      console.warn(
        `  ⚠ 第 ${start + 1} 行：引用嵌套超过 ${MAX_QUOTE_DEPTH} 层，按纯文本处理` +
        `（再深也没有视觉出口，且会炸栈）`
      );
    } else {
      // 行号映射（坑 23-b）：剥前缀不删行，第 k 行仍是原文件的 start + k 行；
      // C13：还要叠加外层 frontmatter / 引用偏移，否则含 frontmatter 的引用内子块整体少 offset 行
      const children = parseBlocks(stripped, id, { lineOffset: start + outerOffset, depth: depth + 1, quoteDepth: depth + 1, diagnostics: diags });
      // 退化成"只有段落"时仍走老路径：保住 v1.0 的字节基线
      if (children.some((c) => c.type !== 'paragraph')) {
        return { text: '', end, children };
      }
    }
  }

  // 分段：空行分段（两个段落不能被粘成一行），嵌套层级变化也要分段
  // （「外层在说一件事」和「内层在补充另一件事」是两层意思，粘成一句就废了）
  const paras: string[] = [];
  let cur: string[] = [];
  let curLvl = buf.length ? buf[0].lvl : 1;
  for (const l of buf) {
    const isBlank = l.text.trim() === '';
    if (isBlank || l.lvl !== curLvl) {
      if (cur.length) { paras.push(joinLinesWithBreaks(cur)); cur = []; }
      curLvl = l.lvl;
      if (isBlank) continue;
    }
    cur.push(l.text);
  }
  if (cur.length) paras.push(joinLinesWithBreaks(cur));
  return { text: paras.map((p) => renderInline(p).replace(/\u0000BR\u0000/g, '<br>')).join('\n'), end };
}

/**
 * 收集脚注定义（v1.4b 批次 C）。
 *
 * `[^1]: 注文` 这种行不是正文，要从流里摘走；但它**必须原地留空行**——
 * 直接删行会让后面所有块的 src 整体上移，回写就切错行了（坑 23-b 的同一类）。
 * 返回的 at 记录"定义区在原文件里的行区间"，给合成出来的注块当 src。
 */
/** 与 parseBlocks 完全同源的围栏开启判断（排除 info string 含反引号的反引号行） */
function matchFenceOpen(line: string): RegExpMatchArray | null {
  const m = line.match(RE_FENCE);
  if (!m) return null;
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return m;
}

/** 遮掉围栏代码块与行内代码跨度：脚注扫描不能把代码里的 `[^1]` 当真（C15） */
function maskCodeForScan(lines: string[]): string[] {
  const out: string[] = [];
  let fence: { ch: string; len: number } | null = null;
  for (const line of lines) {
    if (!fence) {
      const fl = matchFenceOpen(line);
      if (fl) { fence = { ch: fl[2][0], len: fl[2].length }; out.push(''); continue; }
    } else {
      const cl = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (cl && cl[1][0] === fence.ch && cl[1].length >= fence.len) { fence = null; out.push(''); continue; }
    }
    if (fence) { out.push(''); continue; }
    out.push(line.replace(/`+[^`]*`+/g, ' '));
  }
  return out;
}

function collectFootnotes(lines: string[]): { lines: string[]; notes: (FootNote & { src: SourceRange })[]; at?: { start: number; end: number } } {
  const notes: (FootNote & { src: SourceRange })[] = [];
  const out = lines.slice();
  let at: { start: number; end: number } | undefined;
  let fence: { ch: string; len: number } | null = null;
  for (let i = 0; i < out.length; i++) {
    // C15：围栏代码块里的 `[^1]: ...` 是示例文本，不是脚注定义
    if (!fence) {
      const fl = matchFenceOpen(out[i]);
      if (fl) { fence = { ch: fl[2][0], len: fl[2].length }; continue; }
    } else {
      const cl = out[i].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (cl && cl[1][0] === fence.ch && cl[1].length >= fence.len) fence = null;
      continue;
    }
    const m = out[i].match(FOOTNOTE_DEF_RE);
    if (!m) continue;
    const start = i;
    const body = [m[2]];
    out[i] = '';
    i++;
    // 续行：缩进两格以上的后续行
    while (i < out.length && /^\s{2,}\S/.test(out[i])) {
      body.push(out[i].trim());
      out[i] = '';
      i++;
    }
    i--;
    // A1：每条定义记录自身的行区间（含缩进续行），中文续行用 joinSoftLines 不强插空格
    notes.push({ id: m[1], text: joinSoftLines(body.filter(Boolean)), src: { start, end: i } });
    at = at ? { start: at.start, end: i } : { start, end: i };
  }
  return { lines: out, notes, at };
}

/**
 * 抽取 YAML frontmatter 的**纯规则子集**：仅首行 `---` 到下一个 `---`，
 * 单行 `key: value`，支持成对单/双引号，不引入 YAML 库（确定性优先）。
 * 未闭合的 `---` 不当 frontmatter（避免误伤水平线）；非法行产 FM-002 诊断而不静默吞。
 * 返回剩余行与 lineOffset：后续块的 src 仍是原文件绝对行号，回写定位不会错位。
 */
function extractFrontmatter(lines: string[]): {
  lines: string[]; lineOffset: number; frontmatter?: Record<string, string>; diagnostics: Diagnostic[];
} {
  if (!lines.length || lines[0].trim() !== '---') return { lines, lineOffset: 0, diagnostics: [] };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^\s*---\s*$/.test(lines[i])) { end = i; break; }
  }
  if (end < 0) return { lines, lineOffset: 0, diagnostics: [] };
  const frontmatter: Record<string, string> = Object.create(null);
  const diagnostics: Diagnostic[] = [];
  for (let i = 1; i < end; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const m = raw.match(/^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/);
    if (!m) {
      diagnostics.push({
        rule: 'FM-002', severity: 'warning', line: i,
        message: `frontmatter 第 ${i + 1} 行不是合法 key: value`,
        suggestion: '写成 key: value（纯规则子集，不支持嵌套/列表等复杂 YAML）',
        blocksExport: false,
      });
      continue;
    }
    let val = m[2].trim();
    if (val.length >= 2 && val[0] === '"' && val[val.length - 1] === '"') {
      const inner = val.slice(1, -1);
      if (!/(?<!\\)"/.test(inner)) val = inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (val.length >= 2 && val[0] === "'" && val[val.length - 1] === "'") {
      const inner = val.slice(1, -1);
      if (!inner.includes("'")) val = inner;
    }
    if (Object.prototype.hasOwnProperty.call(frontmatter, m[1])) {
      diagnostics.push({
        rule: 'FM-002', severity: 'warning', line: i,
        message: `frontmatter 重复键 ${m[1]}`,
        suggestion: '删除重复行，后写的值会覆盖先写的',
        blocksExport: false,
      });
    }
    frontmatter[m[1]] = val;
  }
  return { lines: lines.slice(end + 1), lineOffset: end + 1, frontmatter, diagnostics };
}

export function parseMarkdown(md: string, source = 'input.md'): ContentIR {
  const original = md.replace(/\r\n/g, '\n').split('\n');
  const fm = extractFrontmatter(original);
  const fn = collectFootnotes(fm.lines);
  const lines = fn.lines;
  let n = 0;
  const id = () => `b${(++n).toString().padStart(3, '0')}`;
  // C16：解析期诊断（MD-001 未闭合代码块等）由解析器收集，随 IR 返回给 check / render
  const diagnostics: Diagnostic[] = [...fm.diagnostics];
  const blocks = parseBlocks(lines, id, { lineOffset: fm.lineOffset, depth: 0, quoteDepth: 0, diagnostics });

  // 文末注：合成一块，src 指回定义区（回写时能定位，不会当成"没有源码位置"）
  if (fn.notes.length) {
    blocks.push({
      id: id(),
      type: 'footnotes',
      text: '',
      footnotes: fn.notes.map((n) => ({
        id: n.id,
        text: renderInline(n.text),
        src: { start: n.src.start + fm.lineOffset, end: n.src.end + fm.lineOffset },
      })),
      src: fn.at ? { start: fn.at.start + fm.lineOffset, end: fn.at.end + fm.lineOffset } : { start: 0, end: 0 },
    });
  }

  const titleBlock = blocks.find((b) => b.type === 'heading' && b.level === 1);

  // A1-8：正文 [^id] 引用若无对应定义，产出 FN-001 诊断。
  // 未定义引用仍保留上标（不静默消失），但 check/预检能报出来。
  // 定义行已被 collectFootnotes 清空，这里扫到的都是正文引用。
  const defined = new Set(fn.notes.map((n) => n.id));
  // C15：扫引用前先遮掉围栏代码块与行内代码（代码里的 `[^1]` 不是引用）
  const scanLines = maskCodeForScan(lines);
  scanLines.forEach((ln, i) => {
    const re = /\[\^([^\]\s]{1,40})\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ln)) !== null) {
      if (!defined.has(m[1])) {
        diagnostics.push({
          rule: 'FN-001',
          severity: 'warning',
          line: i + fm.lineOffset,
          message: `未定义脚注引用 [^${m[1]}]：正文有上标，但文末没有对应注文`,
          suggestion: `补一行 [^${m[1]}]: 注文，或删除该引用`,
          blocksExport: false,
        });
      }
    }
  });

  return {
    version: '1',
    meta: {
      title: fm.frontmatter && Object.prototype.hasOwnProperty.call(fm.frontmatter, 'title')
        ? fm.frontmatter.title
        : (titleBlock ? titleBlock.text.replace(/<[^>]+>/g, '') : undefined),
      locale: 'zh-CN',
      source,
      ...(fm.frontmatter ? { frontmatter: fm.frontmatter } : {}),
    },
    blocks,
    diagnostics,
  };
}

interface ParseCtx {
  /** 这批行在原文件里的起始行号：子块的 src 必须是**绝对行号**，否则回写会切错行 */
  lineOffset: number;
  /** 引用嵌套深度（0 = 正文） */
  depth: number;
  /** 当前这批块被几层 `>` 包着；回写时要把前缀补回去 */
  quoteDepth: number;
  /** C16：解析期诊断收集槽（MD-001 等）；由 parseMarkdown 注入，递归共享 */
  diagnostics?: Diagnostic[];
}

/**
 * 块级解析主循环。
 *
 * lines 可以是整篇文档，也可以是"剥掉一层 > 之后"的引用内容 —— 递归只这一处，
 * 不再为引用单独写一套块识别（写两套必然漂移）。
 */
function parseBlocks(lines: string[], id: () => string, ctx: ParseCtx): Block[] {
  const blocks: Block[] = [];
  const push = (b: Omit<Block, 'id'>) => {
    blocks.push({ ...b, id: id(), ...(ctx.quoteDepth ? { quoteDepth: ctx.quoteDepth } : {}) });
  };
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // ① 围栏代码块：``` 与 ~~~ 都算，收尾长度不短于开启
    const fence = matchFenceOpen(line);
    if (fence) {
      const start = i;
      const marker = fence[2];
      // info string 必须整串留着：```chart line 的类型就在第二个词里，
      // 只取第一段会把折线图静默降级成柱状图
      const info = fence[3].trim();
      const lang = info;
      const buf: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        const close = lines[i].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) { closed = true; break; }
        buf.push(lines[i++]);
      }
      if (closed) i++;
      else {
        // C16：未闭合围栏以前静默吞到文末 —— 现在给诊断（输出不变，但必须可见）
        ctx.diagnostics?.push({
          rule: 'MD-001',
          severity: 'warning',
          line: start + ctx.lineOffset,
          message: `代码块未闭合：第 ${start + ctx.lineOffset + 1} 行的围栏缺少收尾（已按到文末处理）`,
          suggestion: '在代码结束处补一行 ``` 或 ~~~',
          blocksExport: false,
        });
      }
      const raw = buf.join('\n');
      if (/^chart\b|^chart:/i.test(info)) {
        const chart = parseChart(raw, info);
        push({ type: 'chart', text: raw, lang, chart, src: { start, end: i - 1 } });
      } else {
        push({ type: 'code', text: raw, lang, src: { start, end: i - 1 } });
      }
      continue;
    }

    // ①.5 分页符：:::page 单行。
    //
    // 为什么不复用 `---`：CommonMark 里 `---` 是 thematic break（水平线），
    // 而且紧跟段落行时还是 Setext 二级标题 —— 同一个符号已经有两义，
    // 再占用它做分页，从别处粘来的文档会满篇硬分页。分页必须是显式指令。
    //
    // 必须排在指令块识别之前，否则 `:::page` 会被当成"缺收尾"的指令块直接报错。
    if (/^:::\s*page\s*$/i.test(line.trim())) {
      const start = i;
      i++;
      // 按其它指令块的肌肉记忆写成 `:::page` + `:::` 也认（收尾行白送）
      if (i < lines.length && /^:::\s*$/.test(lines[i].trim())) i++;
      push({ type: 'page-break', text: '', src: { start, end: i - 1 } });
      continue;
    }

    // ② 指令块：:::stat / :::quote / :::steps —— 未闭合就是吞内容，必须报错
    const dir = line.trim().match(/^:::\s*([A-Za-z][\w-]*)\s*(.*)$/);
    if (dir) {
      const start = i;
      const kind = dir[1].toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length) {
        const cur = lines[i];
        if (/^:::\s*$/.test(cur.trim())) break;
        if (/^#{1,6}\s/.test(cur) || /^(`{3,}|~{3,})/.test(cur) || /^:::\s*[A-Za-z]/.test(cur)) {
          const what = /^(`{3,}|~{3,})/.test(cur) ? '代码块' : /^:::\s*[A-Za-z]/.test(cur) ? '另一个指令块' : '标题';
          throw new Error(
            `指令块未闭合：第 ${start + ctx.lineOffset + 1} 行 :::${kind} 在第 ${i + ctx.lineOffset + 1} 行撞上了${what}，八成是忘了写收尾的 :::\n` +
            `  不收尾会把后面所有内容都吞进这个块里`
          );
        }
        buf.push(cur);
        i++;
      }
      if (i >= lines.length) {
        throw new Error(
          `指令块未闭合：第 ${start + ctx.lineOffset + 1} 行 :::${kind} 没有收尾的 :::\n` +
          `  不收尾会把后面所有内容都吞进这个块里，所以这里直接报错`
        );
      }
      i++;
      const block = buildDirective(kind, dir[2].trim(), buf, start + ctx.lineOffset + 1);
      // C14：走 push() 才能带上 quoteDepth（引用里的 :::stat 回写时才知道要补 `>` 前缀）
      push({ ...block, src: { start, end: i - 1 } });
      continue;
    }

    // ③ 缩进代码块（4 空格 / Tab）—— 走到这里说明不在列表内，可以安全判定
    if (/^( {4}|\t)/.test(line) && line.trim() !== '') {
      const start = i;
      const buf: string[] = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || lines[i].trim() === '')) {
        buf.push(lines[i].replace(/^( {4}|\t)/, ''));
        i++;
      }
      while (buf.length && buf[buf.length - 1].trim() === '') buf.pop();
      push({ type: 'code', text: buf.join('\n'), lang: '', src: { start, end: start + buf.length - 1 } });
      continue;
    }

    // ④ 图片：独占一行的 ![alt](src "title") 成块（编译期内嵌 data URI）
    //    夹在文字中间的走行内图，不抢块位
    //    目标支持 <含空格路径> 与未包裹的含空格路径；无空格路径输出逐字节不变。
    //    v2.6：行尾可选 {...} 装裱帧参数（frame/tone/rotate/border…），无 {} 时输出逐字节不变。
    const img = line.match(RE_IMAGE_BLOCK);
    if (img) {
      const alt = img[1] || '';
      const rawSrc = img[2].trim();
      const src = rawSrc.startsWith('<') && rawSrc.endsWith('>') ? rawSrc.slice(1, -1) : rawSrc;
      const image: ImageAsset = { src, alt, width: 0, height: 0 };
      if (img[4] !== undefined) {
        try {
          image.frame = parseImageFrameArgs(img[4]);
        } catch (e) {
          throw new Error(`${(e as Error).message}（第 ${i + ctx.lineOffset + 1} 行图片）`);
        }
      }
      push({
        type: 'image', text: renderInline(alt), image,
        src: { start: i, end: i },
      });
      i++;
      continue;
    }

    // ⑤ ATX 标题
    const atx = line.match(RE_ATX);
    if (atx && (atx[2] === undefined || atx[2].trim() !== '')) {
      push({ type: 'heading', level: atx[1].length, text: renderInline((atx[2] || '').trim()), src: { start: i, end: i } });
      i++;
      continue;
    }

    // ⑤ Setext 标题：文字下一行是 === 或 ---（必须早于水平线判定）
    if (
      line.trim() !== '' &&
      i + 1 < lines.length &&
      RE_SETEXT.test(lines[i + 1]) &&
      !/^\s*(#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>|\||```|~~~|:::)/.test(line)
    ) {
      const level = lines[i + 1].trim()[0] === '=' ? 1 : 2;
      push({ type: 'heading', level, text: renderInline(line.trim()), src: { start: i, end: i + 1 } });
      i += 2;
      continue;
    }

    // ⑤.5 定义式列表：`术语` 换行 `: 定义`（可以有多个 `: ` 行）
    if (line.trim() !== '' && !/^\s*:/.test(line) && i + 1 < lines.length && /^\s*:\s+\S/.test(lines[i + 1])) {
      const start = i;
      const defList: { term: string; def: string }[] = [];
      let term = line.trim();
      i++;
      while (i < lines.length) {
        const m = lines[i].match(/^\s*:\s+(.*)$/);
        if (m) { defList.push({ term: renderInline(term), def: renderInline(m[1].trim()) }); i++; continue; }
        // 空行之后还是 `: ` 就继续（松散写法），否则结束
        if (lines[i].trim() === '') {
          let j = i + 1;
          while (j < lines.length && lines[j].trim() === '') j++;
          if (j < lines.length && /^\s*:\s+\S/.test(lines[j])) { i = j; continue; }
          break;
        }
        // 下一个术语：紧跟着的普通行（排除块级语法，避免劫持 hr / 列表 / ~~~ / 独立图片）
        if (
          lines[i].trim() !== '' &&
          !/^\s*[:>#`|~]/.test(lines[i]) &&
          !RE_HR.test(lines[i]) &&
          !RE_ITEM.test(lines[i]) &&
          !/^\s*!\[[^\]]*\]\(/.test(lines[i])
        ) {
          term = lines[i].trim();
          i++;
          continue;
        }
        break;
      }
      push({ type: 'deflist', text: '', defList, src: { start, end: i - 1 } });
      continue;
    }

    // ⑥ 水平线（--- / *** / ___，允许中间夹空格）
    if (RE_HR.test(line)) {
      push({ type: 'divider', text: '', src: { start: i, end: i } });
      i++;
      continue;
    }

    // ⑦ 表格：表头行 + 分隔行，列数必须对齐
    if (isTableStart(line, lines[i + 1])) {
      const { spec, end } = parseTable(lines, i);
      push({ type: 'table', text: lines.slice(i, end + 1).join('\n'), table: spec, src: { start: i, end } });
      i = end + 1;
      continue;
    }

    // ⑧ 引用：内部若含块级元素，递归成 children（§23）
    if (RE_QUOTE.test(line)) {
      const start = i;
      const q = parseQuote(lines, i, id, ctx.depth, ctx.lineOffset, ctx.diagnostics);
      i = q.end + 1;
      if (q.asList) {
        push({
          type: 'list', text: '', ordered: q.asList.ordered,
          items: q.asList.tree.map((it) => it.text), listTree: q.asList.tree,
          src: { start, end: i - 1 },
        });
      } else if (q.children) {
        push({ type: 'quote', text: '', children: q.children, src: { start, end: i - 1 } });
      } else {
        push({ type: 'quote', text: q.text, src: { start, end: i - 1 } });
      }
      continue;
    }

    // ⑨ 列表（- * + 与 1. 1)，含嵌套、续行、任务列表）
    if (RE_ITEM.test(line) && !RE_HR.test(line)) {
      const start = i;
      const l = parseList(lines, i, false);
      i = l.end + 1;
      push({
        type: 'list', text: '', ordered: l.ordered,
        items: l.tree.map((it) => it.text), listTree: l.tree,
        src: { start, end: i - 1 },
      });
      continue;
    }

    // ⑩ 空行
    if (line.trim() === '') { i++; continue; }

    // ⑪ 段落：合并软换行直到下一个块标记
    const start = i;
    const buf: string[] = [];
    let hard: boolean[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (cur.trim() === '') break;
      if (buf.length && /^\s*(#{1,6}\s|>|```|~~~|:::|\||(?:[-*+]|\d{1,9}[.)])\s)/.test(cur)) break;
      if (buf.length && RE_IMAGE_BLOCK.test(cur)) break;
      if (buf.length && RE_HR.test(cur)) break;
      if (buf.length && i + 1 < lines.length && RE_SETEXT.test(lines[i + 1]) && !RE_ITEM.test(cur)) break;
      hard.push(hasHardBreak(cur));
      buf.push(cur);
      i++;
    }
    // 硬换行：行尾两空格/反斜杠 → <br>；行首加粗标签（**…**）同样保留换行；
    // 其余仍按软换行拼（中文直连、拉丁补空格）
    const text = joinLinesWithBreaks(buf, hard);
    push({
      type: 'paragraph',
      text: renderInline(text).replace(/\u0000BR\u0000/g, '<br>'),
      src: { start, end: i - 1 },
    });
  }

  // 行号归一：本层解析用的是"这批行"的局部下标，加偏移后才是原文件绝对行号（坑 23-b）。
  // 只偏移这一层，children 的 src 在递归里已经算成绝对行号，不能再加一次。
  if (ctx.lineOffset) {
    for (const b of blocks) if (b.src) b.src = { start: b.src.start + ctx.lineOffset, end: b.src.end + ctx.lineOffset };
  }
  return blocks;
}
