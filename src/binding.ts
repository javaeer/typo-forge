// 源码级双向绑定：把块编辑精确写回 Markdown 原文
// 关键：只替换目标块的行区间，其余字节原样保留（确定性 + 不破坏用户格式）
import { Block } from './types';
import { htmlToPlain } from './inline';
import { blockToMarkdown, rewriteBlock } from './rewrite';
import { formOf, BlockForm } from './block-forms';

// 序列化实现搬到 rewrite.ts（回写保真与"按语义重写"是同一件事的两面，
// 分开放会形成 binding ⇄ rewrite 的循环依赖）。这里转出去，老调用方不用改。
export { blockToMarkdown };

// 把块的显示文本（IR 里的 text/items）还原成可编辑的纯文本
export function blockToEditable(block: Block): string {
  if (block.type === 'list' && block.listTree?.length)
    return block.listTree.map((it) => `${'  '.repeat(it.depth)}${htmlToPlain(it.text)}`).join('\n');
  if (block.type === 'list') return (block.items || []).map((it) => htmlToPlain(it)).join('\n');
  if (block.type === 'table' && block.table)
    return [block.table.head, ...block.table.rows].map((r) => r.map(htmlToPlain).join(' | ')).join('\n');
  if (block.type === 'deflist' && block.defList) {
    const out: string[] = [];
    let last: string | null = null;
    for (const it of block.defList) {
      if (it.term !== last) { out.push(htmlToPlain(it.term)); last = it.term; }
      out.push(`: ${htmlToPlain(it.def)}`);
    }
    return out.join('\n');
  }
  if (block.type === 'footnotes' && block.footnotes)
    return block.footnotes.map((n) => `[^${n.id}]: ${htmlToPlain(n.text)}`).join('\n');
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
  // 文本类块先走 token 级保真（v1.4b §26.3）：改一个字不该把 **加粗** 洗掉。
  // 指令块与表格仍走"按语义重写"—— 前者的 `:::` 围栏不是行内语法，
  // 后者要重排竖线对齐，两者都用结构化还原更准。
  if (['paragraph', 'heading', 'quote', 'list', 'table'].includes(block.type)) {
    const r = rewriteBlock(markdown, block, newText);
    if (!r.rewritten) return r.markdown;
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
//
// v2.7：带 `form`（结构化字段，给块级表单用）。form 是源码的投影 ——
// 前端按 form.kind 渲染表单，保存时发回服务端由 applyForm 生成标准源码。
// 不传 markdown 时 form 仍可提取（只是文本字段回退到纯文本，丢行内标记），
// 所以老调用方只取 text 不受影响。
export function editableBlocks(
  blocks: Block[],
  markdown?: string,
  depth = 0,
): {
  id: string; type: string; text: string; start: number; end: number; depth: number;
  form: BlockForm | null;
}[] {
  const out: {
    id: string; type: string; text: string; start: number; end: number; depth: number;
    form: BlockForm | null;
  }[] = [];
  for (const b of blocks) {
    // 容器块自己不列出来（它的 text 是空的，改它没有意义），只列它里面的子块
    if (b.children?.length) {
      out.push(...editableBlocks(b.children, markdown, depth + 1));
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
      form: formOf(b, markdown),
    });
  }
  return out;
}
