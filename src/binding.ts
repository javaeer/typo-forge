// 源码级双向绑定：把块编辑精确写回 Markdown 原文
// 关键：只替换目标块的行区间，其余字节原样保留（确定性 + 不破坏用户格式）
import { Block } from './types';
import { htmlToPlain } from './inline';

// 表格回写：按**显示宽度**对齐（中文算 2 列），这样等宽字体下竖线才是齐的
function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  }
  return w;
}

function tableToMarkdown(head: string[], rows: string[][]): string[] {
  const cols = head.length;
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
      return items.map((it, i) => {
        // 回写保留嵌套：行首的缩进由原文的空格反映，这里按 2 空格还原一层
        const lead = (it.match(/^\s*/) || [''])[0].length;
        const depth = Math.floor(lead / 2);
        return `${'  '.repeat(depth)}${block.ordered ? `${i + 1}.` : '-'} ${it.trim()}`;
      });
    }
    case 'table': {
      const t = block.table;
      if (!t) return text.split('\n');
      const rows = text
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => l.split('|').map((c) => c.trim()).filter((c, i, arr) => !(c === '' && (i === 0 || i === arr.length - 1))));
      return tableToMarkdown(rows[0] || t.head, rows.slice(1).length ? rows.slice(1) : t.rows);
    }
    case 'divider':
      return ['---'];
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

// 把块的显示文本（IR 里的 text/items）还原成可编辑的纯文本
export function blockToEditable(block: Block): string {
  if (block.type === 'list' && block.listTree?.length)
    return block.listTree.map((it) => `${'  '.repeat(it.depth)}${htmlToPlain(it.text)}`).join('\n');
  if (block.type === 'list') return (block.items || []).map((it) => htmlToPlain(it)).join('\n');
  if (block.type === 'table' && block.table)
    return [block.table.head, ...block.table.rows].map((r) => r.map(htmlToPlain).join(' | ')).join('\n');
  if (block.type === 'directive' && block.directive?.items.length)
    return block.directive.items.map((it) => htmlToPlain(it)).join('\n');
  return htmlToPlain(block.text);
}

// 编辑块：返回新的完整 Markdown
export function patchBlock(markdown: string, block: Block, newText: string): string {
  if (!block.src) throw new Error('块缺少源码位置信息，无法回写');
  // 容器块（引用里还有表格/列表/代码）不能整块改写成一段文字 —— 那样等于把子块删了。
  // 宁可报错让用户逐个编辑，也不做一件"看起来成功"的破坏性操作。
  if (block.children?.length) {
    throw new Error(
      `这个引用里还有 ${block.children.length} 个子块（${block.children.map((c) => c.type).join('、')}），` +
      `不能整块改写\n  请逐个编辑子块，否则表格/列表会被压成一段文字`
    );
  }
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { start, end } = block.src;
  if (start < 0 || end >= lines.length || start > end) {
    throw new Error(`源码位置越界：${start}-${end} / 共 ${lines.length} 行`);
  }
  // 引用内的块：源码那几行都带 `> ` 前缀，回写必须补回去，
  // 否则改一个字就把表格从引用里搬了出来（坑 23-b 的第二种表现）
  const depth = block.quoteDepth || 0;
  const raw = blockToMarkdown(block, newText);
  const replacement = depth
    ? raw.map((l) => (l.trim() === '' ? '>'.repeat(depth) : `${'> '.repeat(depth)}${l}`))
    : raw;
  const result = [...lines.slice(0, start), ...replacement, ...lines.slice(end + 1)];
  return result.join('\n');
}

// 给定 markdown，返回每个块的可编辑信息（供 Studio 展示）
export function editableBlocks(
  blocks: Block[],
  depth = 0,
): { id: string; type: string; text: string; start: number; end: number; depth: number }[] {
  const out: { id: string; type: string; text: string; start: number; end: number; depth: number }[] = [];
  for (const b of blocks) {
    // 容器块自己不列出来（它的 text 是空的，改它没有意义），只列它里面的子块
    if (b.children?.length) {
      out.push(...editableBlocks(b.children, depth + 1));
      continue;
    }
    if (!b.src) continue;
    out.push({
      id: b.id,
      // 大纲标签：指令块显示具体种类（stat/quote/steps），比一个笼统的 directive 有用
      type: b.directive ? b.directive.kind : b.type,
      text: blockToEditable(b),
      start: b.src.start,
      end: b.src.end,
      depth,
    });
  }
  return out;
}
