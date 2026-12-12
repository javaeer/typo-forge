// 源码级双向绑定：把块编辑精确写回 Markdown 原文
// 关键：只替换目标块的行区间，其余字节原样保留（确定性 + 不破坏用户格式）
import { Block } from './types';

// 把块内容还原成 Markdown 语法
function blockToMarkdown(block: Block, text: string): string[] {
  switch (block.type) {
    case 'heading': {
      const level = '#'.repeat(block.level || 1);
      return [`${level} ${text}`];
    }
    case 'quote':
      return text.split('\n').map((l) => `> ${l}`);
    case 'code':
      return ['```' + (block.lang || ''), ...text.split('\n'), '```'];
    case 'list': {
      const items = text.split('\n').filter(Boolean);
      return items.map((it, i) => (block.ordered ? `${i + 1}. ${it}` : `- ${it}`));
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
  if (block.type === 'list') return (block.items || []).map((it) => it.replace(/<[^>]+>/g, '')).join('\n');
  if (block.type === 'directive' && block.directive?.items.length)
    return block.directive.items.map((it) => it.replace(/<[^>]+>/g, '')).join('\n');
  return block.text.replace(/<strong>/g, '').replace(/<\/strong>/g, '').replace(/<[^>]+>/g, '');
}

// 编辑块：返回新的完整 Markdown
export function patchBlock(markdown: string, block: Block, newText: string): string {
  if (!block.src) throw new Error('块缺少源码位置信息，无法回写');
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { start, end } = block.src;
  if (start < 0 || end >= lines.length || start > end) {
    throw new Error(`源码位置越界：${start}-${end} / 共 ${lines.length} 行`);
  }
  const replacement = blockToMarkdown(block, newText);
  const result = [...lines.slice(0, start), ...replacement, ...lines.slice(end + 1)];
  return result.join('\n');
}

// 给定 markdown，返回每个块的可编辑信息（供 Studio 展示）
export function editableBlocks(blocks: Block[]): { id: string; type: string; text: string; start: number; end: number }[] {
  return blocks
    .filter((b) => b.src)
    .map((b) => ({
      id: b.id,
      // 大纲标签：指令块显示具体种类（stat/quote/steps），比一个笼统的 directive 有用
      type: b.directive ? b.directive.kind : b.type,
      text: blockToEditable(b),
      start: b.src!.start,
      end: b.src!.end,
    }));
}
