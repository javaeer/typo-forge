// ① 内容层：Markdown → ContentIR
//
// 这一层的顺序不是随手排的，是按 CommonMark 的块级优先级定的：
//   围栏代码 → 指令块 → 缩进代码 → ATX 标题 → Setext 标题 → 水平线
//   → 表格 → 引用 → 列表 → 段落
// 最容易踩的坑是 Setext 与水平线抢 "---"：前面有段落行时它是下划线，
// 前面是空行时它才是分隔线。顺序放反，`标题\n---` 就会被拆成「段落 + 分隔线」。
//
// 纯函数、无 IO，保证确定性。
import { ContentIR, Block, Directive, DirectiveKind, ListItem, TableSpec, TableAlign } from './types';
import { parseChart } from './chart/parse';
import { renderInline, joinSoftLines, hasHardBreak } from './inline';

const DIRECTIVES: DirectiveKind[] = ['stat', 'quote', 'steps'];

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
    if (isCont && lastText && !inQuote) {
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

function parseQuote(lines: string[], start: number): { text: string; end: number; asList?: ParsedList } {
  const buf: { lvl: number; text: string }[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (RE_QUOTE.test(line)) {
      // 一次剥净嵌套层级：卡片上 `>>>` 的层级没有视觉出口，但文字不能带 &gt;
      const m = line.match(/^( {0,3}>\s?)+/);
      const lvl = m ? (m[0].match(/>/g) || []).length : 1;
      buf.push({ lvl, text: line.replace(/^( {0,3}>\s?)+/, '') });
      i++;
      continue;
    }
    // 惰性续行：引用段落里的裸文本行（CommonMark 允许）
    if (line.trim() !== '' && buf.length && !/^\s*(#{1,6}\s|```|~~~|:::|\|)/.test(line)) {
      buf.push({ lvl: buf[buf.length - 1].lvl, text: line });
      i++;
      continue;
    }
    break;
  }
  // 引用里如果整段都是列表，就按列表出（否则卡片上会是「- 甲 - 乙」一行）
  const nonEmpty = buf.filter((l) => l.text.trim() !== '');
  if (nonEmpty.length && nonEmpty.every((l) => RE_ITEM.test(l.text))) {
    const plain = buf.map((l) => l.text);
    return { text: '', end: i - 1, asList: parseList(plain, plain.findIndex((l) => RE_ITEM.test(l)), true) };
  }
  // 分段：空行分段（两个段落不能被粘成一行），嵌套层级变化也要分段
  // （「外层在说一件事」和「内层在补充另一件事」是两层意思，粘成一句就废了）
  const paras: string[] = [];
  let cur: string[] = [];
  let curLvl = buf.length ? buf[0].lvl : 1;
  for (const l of buf) {
    const isBlank = l.text.trim() === '';
    if (isBlank || l.lvl !== curLvl) {
      if (cur.length) { paras.push(joinSoftLines(cur)); cur = []; }
      curLvl = l.lvl;
      if (isBlank) continue;
    }
    cur.push(l.text);
  }
  if (cur.length) paras.push(joinSoftLines(cur));
  return { text: paras.map((p) => renderInline(p)).join('\n'), end: i - 1 };
}

export function parseMarkdown(md: string, source = 'input.md'): ContentIR {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  let n = 0;
  const id = () => `b${(++n).toString().padStart(3, '0')}`;
  const push = (b: Omit<Block, 'id'>) => blocks.push({ ...b, id: id() });

  while (i < lines.length) {
    const line = lines[i];

    // ① 围栏代码块：``` 与 ~~~ 都算，收尾长度不短于开启
    const fence = line.match(RE_FENCE);
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      const start = i;
      const marker = fence[2];
      // info string 必须整串留着：```chart line 的类型就在第二个词里，
      // 只取第一段会把折线图静默降级成柱状图
      const info = fence[3].trim();
      const lang = info;
      const buf: string[] = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
        buf.push(lines[i++]);
      }
      if (i < lines.length) i++;
      const raw = buf.join('\n');
      if (/^chart\b|^chart:/i.test(info)) {
        const chart = parseChart(raw, info);
        push({ type: 'chart', text: raw, lang, chart, src: { start, end: i - 1 } });
      } else {
        push({ type: 'code', text: raw, lang, src: { start, end: i - 1 } });
      }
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
        if (/^#{1,6}\s/.test(cur) || /^```/.test(cur) || /^:::\s*[A-Za-z]/.test(cur)) {
          const what = /^```/.test(cur) ? '代码块' : /^:::\s*[A-Za-z]/.test(cur) ? '另一个指令块' : '标题';
          throw new Error(
            `指令块未闭合：第 ${start + 1} 行 :::${kind} 在第 ${i + 1} 行撞上了${what}，八成是忘了写收尾的 :::\n` +
            `  不收尾会把后面所有内容都吞进这个块里`
          );
        }
        buf.push(cur);
        i++;
      }
      if (i >= lines.length) {
        throw new Error(
          `指令块未闭合：第 ${start + 1} 行 :::${kind} 没有收尾的 :::\n` +
          `  不收尾会把后面所有内容都吞进这个块里，所以这里直接报错`
        );
      }
      i++;
      const block = buildDirective(kind, dir[2].trim(), buf, start + 1);
      blocks.push({ ...block, id: id(), src: { start, end: i - 1 } });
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
    const img = line.match(/^\s*!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)\s*$/);
    if (img) {
      const alt = img[1] || '';
      push({
        type: 'image', text: renderInline(alt),
        image: { src: img[2], alt, width: 0, height: 0 },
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

    // ⑧ 引用
    if (RE_QUOTE.test(line)) {
      const start = i;
      const q = parseQuote(lines, i);
      i = q.end + 1;
      if (q.asList) {
        push({
          type: 'list', text: '', ordered: q.asList.ordered,
          items: q.asList.tree.map((it) => it.text), listTree: q.asList.tree,
          src: { start, end: i - 1 },
        });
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
      if (buf.length && RE_HR.test(cur)) break;
      if (buf.length && i + 1 < lines.length && RE_SETEXT.test(lines[i + 1]) && !RE_ITEM.test(cur)) break;
      hard.push(hasHardBreak(cur));
      buf.push(cur);
      i++;
    }
    // 硬换行：行尾两空格/反斜杠 → <br>，其余按软换行拼（中文直连、拉丁补空格）
    let text = '';
    for (let k = 0; k < buf.length; k++) {
      const cur = buf[k].replace(/( {2,}|\\)\s*$/, '');
      if (k === 0) { text = cur; continue; }
      text = joinSoftLines([text, cur]);
      if (hard[k - 1]) text += '\u0000BR\u0000';
    }
    push({
      type: 'paragraph',
      text: renderInline(text).replace(/\u0000BR\u0000/g, '<br>'),
      src: { start, end: i - 1 },
    });
  }

  const titleBlock = blocks.find((b) => b.type === 'heading' && b.level === 1);
  return {
    version: '1',
    meta: {
      title: titleBlock ? titleBlock.text.replace(/<[^>]+>/g, '') : undefined,
      locale: 'zh-CN',
      source,
    },
    blocks,
  };
}
