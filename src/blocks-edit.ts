// 块编辑：插入 / 删除 / 改类型 / 调序（v1.4a §26）
//
// 架构判断（§26.1）：**不做 DOM 编辑器**。编辑器的一切操作，最终都是
// 「对 md 字符串的一次区间替换」—— 引擎仍然只吃 md，确定性零成本保住。
//
// 这条约束带来两个好处，都是可验证的：
//   ① 每次操作产出的就是完整新字符串，撤销只需要快照栈，不需要逆操作；
//   ② 所有函数都是纯函数（md 进，md 出），可以脱离浏览器单测。
//
// 反例是"直接改 DOM 再序列化回 md"：那会把用户没碰过的字节也重写一遍，
// 于是"我只改了一个字"变成"整篇格式重排"。
import { Block } from './types';
import { blockToEditable } from './binding';
import { joinSoftLines } from './inline';

/** 插入面板的 12 种块（§26.2）。模板必须自身合法，否则用户点一下就报错 */
export interface MdBlockSnippet {
  id: string;
  label: string;
  /** 插入后光标应落到的行偏移（相对插入片段首行）：让用户能直接改写 */
  caret: number;
  text: string;
}

export const MD_BLOCK_SNIPPETS: MdBlockSnippet[] = [
  { id: 'p', label: '正文', caret: 0, text: '一句正文。\n' },
  { id: 'h2', label: '标题', caret: 0, text: '## 标题\n' },
  { id: 'h3', label: '小标题', caret: 0, text: '### 小标题\n' },
  { id: 'ul', label: '列表', caret: 0, text: '- 甲\n- 乙\n- 丙\n' },
  { id: 'task', label: '待办', caret: 0, text: '- [ ] 甲\n- [x] 乙\n' },
  { id: 'ol', label: '有序列表', caret: 0, text: '1. 甲\n2. 乙\n3. 丙\n' },
  { id: 'table', label: '表格', caret: 0, text: '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n' },
  { id: 'img', label: '图片', caret: 0, text: '![题注](./assets/placeholder-image.svg)\n' },
  { id: 'code', label: '代码', caret: 1, text: '```js\nconst x = 1;\n```\n' },
  { id: 'quote', label: '引用', caret: 0, text: '> 一句话引用\n' },
  { id: 'stat', label: '大数字', caret: 0, text: ':::stat 87%\n一句话说明这个数字\n来源：口径与样本\n:::\n' },
  { id: 'quoteHero', label: '金句', caret: 0, text: ':::quote 署名\n一句值得被放大的话\n:::\n' },
  { id: 'steps', label: '步骤', caret: 0, text: ':::steps 三步走\n1. 第一步\n2. 第二步\n3. 第三步\n:::\n' },
  { id: 'deflist', label: '定义列表', caret: 0, text: '术语\n: 一句定义\n' },
  { id: 'footnote', label: '脚注', caret: 0, text: '正文里的注[^1]。\n\n[^1]: 这句是注文。\n' },
  { id: 'divider', label: '分隔', caret: 0, text: '---\n' },
  { id: 'pagebreak', label: '分页', caret: 0, text: ':::page\n' },
];

export function snippetById(id: string): MdBlockSnippet | undefined {
  return MD_BLOCK_SNIPPETS.find((s) => s.id === id);
}

/** 行区间 → 新数组。所有操作共用这一条，越界一律抛错（静默夹取会切错行） */
function spliceLines(lines: string[], start: number, end: number, insert: string[]): string[] {
  if (start < 0 || end >= lines.length || start > end) {
    throw new Error(`源码位置越界：${start}-${end} / 共 ${lines.length} 行`);
  }
  return [...lines.slice(0, start), ...insert, ...lines.slice(end + 1)];
}

const split = (md: string) => md.replace(/\r\n/g, '\n').split('\n');

/**
 * 在某个块之后插入新块。
 *
 * 为什么插在 `end + 1` 而不是 `end`：块的行区间是闭区间 [start, end]，
 * 插在 end 会把新内容塞进原块的最后一个字节里（比如代码块的收尾 ``` 之前）。
 */
export function insertAfter(md: string, block: Block, snippet: MdBlockSnippet): { markdown: string; at: number } {
  if (!block.src) throw new Error('块缺少源码位置信息，无法插入');
  const lines = split(md);
  const at = block.src.end + 1;
  if (at > lines.length) throw new Error(`插入位置越界：第 ${at + 1} 行`);
  const depth = block.quoteDepth || 0;
  const rawBody = snippet.text.replace(/\n$/, '').split('\n');
  const body = depth
    ? rawBody.map((l) => (l.trim() === '' ? '>'.repeat(depth) : `${'> '.repeat(depth)}${l}`))
    : rawBody;
  const sep = depth ? '>'.repeat(depth) : '';
  // 前后各留一个空行（引用内留空引用行）：md 的块边界靠空行，不留的话新块会和邻块粘成一段
  const need = at < lines.length && lines[at].replace(/>/g, '').trim() === '' ? body : [...body, sep];
  const head = at > 0 && lines[at - 1].replace(/>/g, '').trim() === '' ? need : [sep, ...need];
  const out = [...lines.slice(0, at), ...head, ...lines.slice(at)];
  return { markdown: out.join('\n'), at: at + (head.length - need.length) };
}

/** 追加到文末（没有选中块时的默认行为） */
export function appendSnippet(md: string, snippet: MdBlockSnippet): { markdown: string; at: number } {
  const base = md.replace(/\s*$/, '');
  const body = snippet.text.replace(/\n$/, '');
  const out = `${base}${base ? '\n\n' : ''}${body}\n`;
  return { markdown: out, at: out.replace(/\n$/, '').split('\n').length - 1 };
}

/**
 * 删除块：连同它后面那一个空行一起删。
 * 只删块本身的话，原地会留下「空行 + 空行」，反复删几次文档里就全是空行了。
 */
export function deleteBlock(md: string, block: Block): string {
  if (!block.src) throw new Error('块缺少源码位置信息，无法删除');
  const lines = split(md);
  const { start, end } = block.src;
  let to = end;
  if (to + 1 < lines.length && lines[to + 1].trim() === '') to++;
  else if (start > 0 && lines[start - 1].trim() === '') {
    // 文末块：后面没空行就吃前面的，避免尾部堆空行
    return [...lines.slice(0, start - 1), ...lines.slice(end + 1)].join('\n');
  }
  return [...lines.slice(0, start), ...lines.slice(to + 1)].join('\n');
}

/** 改类型可用目标：只做"同一段文字换个壳"，不做跨结构转换（那属于重写内容） */
export type RetypeTarget = 'paragraph' | 'h2' | 'h3' | 'ul' | 'ol' | 'quote';

export const RETYPE_LABELS: Record<RetypeTarget, string> = {
  paragraph: '正文',
  h2: '标题',
  h3: '小标题',
  ul: '无序列表',
  ol: '有序列表',
  quote: '引用',
};

/**
 * 取块的「内容行」：剥掉原有标记，只留文字。
 *
 * 用 raw 行剥而不是 blockToEditable()：后者走 htmlToPlain，会把 `**加粗**` 洗成
 * 加粗两个字（§26.3 那个 bug）。改类型的场景下标记本来就该跟着走，
 * 所以这里优先保留原文里的行内标记。
 */
function contentLines(md: string, block: Block): string[] {
  if (!block.src) return [];
  const lines = split(md).slice(block.src.start, block.src.end + 1);
  const depth = block.quoteDepth || 0;
  // E11：`>文字`（无空格）也是合法引用行，只剥 `> ` 会把 `>` 带进编辑内容
  const unq = lines.map((l) => {
    let s = l;
    for (let k = 0; k < depth; k++) s = s.replace(/^ {0,3}>(?: |\t)?/, '');
    return s;
  });
  if (unq.length === 0) return [];
  switch (block.type) {
    case 'heading':
      // 只剥空白后的闭合 #（保留 `## C#` / `## F#`）
      return unq.map((l) => l.replace(/^ {0,3}#{1,6}\s+/, '').replace(/\s+#+\s*$/, '').replace(/\s+$/, ''));
    case 'list':
      return unq.filter((l) => l.trim()).map((l) => l.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+/, ''));
    case 'quote':
      return unq.map((l) => l.replace(/^ {0,3}>(?: |\t)?/, ''));
    case 'code': {
      // 去掉首尾围栏（收尾字符与长度须匹配开围栏），中间原样
      const openM = (unq[0] || '').match(/^\s*(`{3,}|~{3,})/);
      if (openM) {
        const ch = openM[1][0];
        const len = openM[1].length;
        const last = unq[unq.length - 1] || '';
        const closeRe = new RegExp(`^\\s*${ch}{${len},}\\s*$`);
        return unq.slice(1, unq.length > 1 && closeRe.test(last) ? -1 : undefined);
      }
      return unq.map((l) => l.replace(/^( {4}|\t)/, ''));
    }
    case 'table':
      return unq.filter((l) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(l));
    case 'divider':
      return [];
    default:
      return unq;
  }
}

/** 允许改类型的来源：只有"一段文字"才有"换个壳"的说法 */
const RETYPE_FROM = new Set(['paragraph', 'heading', 'list', 'quote']);

/**
 * 把内容行套进目标类型的壳里（空内容时给一句占位，避免产出空块）。
 *
 * 为什么表格/代码/图片不许改类型：它们的内容不是"一段文字"，
 * 转成标题只能得到 `## | 甲 | 乙 |` 这种把结构拍平的产物，而后面的行会变成游离文本。
 * 与其产出一个看起来成功、实际把表拆散的文档，不如直接报错让用户先想清楚要什么。
 */
export function retypeBlock(md: string, block: Block, to: RetypeTarget): string {
  if (!block.src) throw new Error('块缺少源码位置信息，无法改类型');
  if (block.children?.length) {
    throw new Error(`这个引用里还有 ${block.children.length} 个子块，请逐个编辑子块`);
  }
  if (!RETYPE_FROM.has(block.type)) {
    const NAME: Record<string, string> = {
      table: '表格', code: '代码块', image: '图片', chart: '图表',
      directive: '指令块', divider: '分隔线', deflist: '定义列表', footnotes: '文末注',
      'page-break': '分页符',
    };
    const what = NAME[block.type] || block.type;
    throw new Error(
      `${what}不能改成文字类型\n  改类型只适用于"一段文字"：正文 / 标题 / 列表 / 引用之间互转；` +
      `${what}要换形态请直接改写源码`,
    );
  }
  const lines = split(md);
  const body = contentLines(md, block);
  const text = body.length ? body : ['（在这里写）'];
  let next: string[];
  switch (to) {
    case 'h2':
      next = [`## ${joinSoftLines(text)}`];
      break;
    case 'h3':
      next = [`### ${joinSoftLines(text)}`];
      break;
    case 'ul':
      next = text.map((l) => `- ${l}`);
      break;
    case 'ol':
      next = text.map((l, i) => `${i + 1}. ${l}`);
      break;
    case 'quote':
      next = text.map((l) => `> ${l}`);
      break;
    default:
      next = text;
  }
  const depth = block.quoteDepth || 0;
  const wrapped = depth ? next.map((l) => (l.trim() === '' ? '>'.repeat(depth) : `${'> '.repeat(depth)}${l}`)) : next;
  return spliceLines(lines, block.src.start, block.src.end, wrapped).join('\n');
}

/**
 * 调序：交换两个块在源码里的位置。
 *
 * 用「切三段再拼」而不是「逐行 swap」：块高不等时逐行 swap 会撕裂块边界。
 * 两块的相对顺序决定切法（a 在前 / b 在前）—— 写反了会把中间那段复制一份。
 */
export function swapBlocks(md: string, a: Block, b: Block): string {
  if (!a.src || !b.src) throw new Error('块缺少源码位置信息，无法调序');
  if (a.id === b.id) return md;
  const [first, second] = a.src.start <= b.src.start ? [a, b] : [b, a];
  const lines = split(md);
  const f = first.src!;
  const s2 = second.src!;
  if (f.end >= s2.start) throw new Error('两个块的行区间重叠，无法调序（引用容器请先展开成子块）');
  const A = lines.slice(f.start, f.end + 1);
  const mid = lines.slice(f.end + 1, s2.start);
  const B = lines.slice(s2.start, s2.end + 1);
  return [...lines.slice(0, f.start), ...B, ...mid, ...A, ...lines.slice(s2.end + 1)].join('\n');
}

/** 撤销栈：md 字符串快照（§26.1）。不需要逆操作，因为每次产出的都是完整新串 */
export class UndoStack {
  private items: string[] = [];
  private limit: number;
  constructor(limit = 20) {
    this.limit = Math.max(2, limit);
  }
  push(md: string): void {
    this.items.push(md);
    if (this.items.length > this.limit) this.items.shift();
  }
  undo(): string | undefined {
    return this.items.pop();
  }
  get depth(): number {
    return this.items.length;
  }
  clear(): void {
    this.items = [];
  }
}

export { blockToEditable };
