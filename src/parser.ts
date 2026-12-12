// ① 内容层：Markdown → ContentIR
// 纯函数、无 IO、无正则魔法之外的依赖，保证确定性。
import { ContentIR, Block, Directive, DirectiveKind } from './types';
import { parseChart } from './chart/parse';

function inline(text: string): string {
  // 仅做安全的行内转换，不做内容改写
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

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
    return { ...base, text: inline(label), directive: d };
  }

  if (kind === 'quote') {
    const text = body.join('\n');
    if (!text.trim()) throw new Error(`引文为空${at}\n  写法：:::quote 署名 然后换行写引文`);
    const d: Directive = { kind: 'quote', value: payload, label: '', note: '', items: [] };
    return { ...base, text: inline(text), directive: d };
  }

  // steps：逐行一步，行首的 1. / - / • 可有可无（序号由版式生成，不靠用户手打）
  const items = body.map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '')).filter(Boolean);
  if (!items.length) throw new Error(`步骤为空${at}\n  写法：每行写一步，行首的 1. 可省`);
  const d: Directive = { kind: 'steps', value: payload, label: '', note: '', items: items.map(inline) };
  return { ...base, text: '', directive: d };
}

export function parseMarkdown(md: string, source = 'input.md'): ContentIR {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  let n = 0;
  const id = () => `b${(++n).toString().padStart(3, '0')}`;

  while (i < lines.length) {
    const line = lines[i];

    // 代码块 / 图表块
    if (/^```/.test(line)) {
      const start = i;
      const lang = line.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++; // 跳过收尾 ```
      const raw = buf.join('\n');
      // 图表块：```chart bar / ```chart:pie —— 解析失败明确抛错，不静默降级
      if (/^chart\b|^chart:/i.test(lang)) {
        const chart = parseChart(raw, lang);
        blocks.push({ id: id(), type: 'chart', text: raw, lang, chart, src: { start, end: i - 1 } });
      } else {
        blocks.push({ id: id(), type: 'code', text: raw, lang, src: { start, end: i - 1 } });
      }
      continue;
    }
    // 指令块：:::stat / :::quote / :::steps —— 同样不静默降级（未闭合就是吞内容，必须报错）
    const dir = line.trim().match(/^:::\s*([A-Za-z][\w-]*)\s*(.*)$/);
    if (dir) {
      const start = i;
      const kind = dir[1].toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length) {
        const cur = lines[i];
        if (/^:::\s*$/.test(cur.trim())) break;
        // 撞上标题/代码块/另一个指令块，说明收尾的 ::: 忘了写 —— 这时候继续吞下去，
        // 后面半篇文章会被静默塞进这个块里，那是最难查的一类错，宁可现在报错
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
      i++; // 跳过收尾 :::
      const block = buildDirective(kind, dir[2].trim(), buf, start + 1);
      blocks.push({ ...block, id: id(), src: { start, end: i - 1 } });
      continue;
    }
    // 图片：独占一行的 ![alt](src "title") —— 编译期把本地文件内嵌成 data URI
    const img = line.match(/^\s*!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)\s*$/);
    if (img) {
      const alt = img[1] || '';
      blocks.push({
        id: id(), type: 'image', text: inline(alt),
        image: { src: img[2], alt, width: 0, height: 0 },
        src: { start: i, end: i },
      });
      i++;
      continue;
    }
    // 标题
    const h = line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      blocks.push({ id: id(), type: 'heading', level: h[1].length, text: inline(h[2]), src: { start: i, end: i } });
      i++;
      continue;
    }
    // 分隔线
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push({ id: id(), type: 'divider', text: '', src: { start: i, end: i } });
      i++;
      continue;
    }
    // 引用
    if (/^>\s?/.test(line)) {
      const start = i;
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ id: id(), type: 'quote', text: inline(buf.join(' ')), src: { start, end: i - 1 } });
      continue;
    }
    // 列表
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const start = i;
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(inline(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '')));
        i++;
      }
      blocks.push({ id: id(), type: 'list', text: '', items, ordered, src: { start, end: i - 1 } });
      continue;
    }
    // 空行
    if (line.trim() === '') {
      i++;
      continue;
    }
    // 段落：合并到空行或下一个块标记为止
    const start = i;
    const buf: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (next.trim() === '') break;
      if (/^:::/.test(next.trim())) break;   // 指令块起点必须断段，否则被吞进上一段
      if (/^(#{1,6}\s|>\s?|```|\s*([-*]|\d+\.)\s|(-{3,}|\*{3,}))$/.test(next)) break;
      buf.push(next);
      i++;
    }
    blocks.push({ id: id(), type: 'paragraph', text: inline(buf.join('')), src: { start, end: i - 1 } });
  }

  const firstHeading = blocks.find((b) => b.type === 'heading' && b.level === 1);
  return {
    version: '1',
    meta: {
      title: firstHeading ? firstHeading.text.replace(/<[^>]+>/g, '') : undefined,
      locale: 'zh-CN',
      source,
    },
    blocks,
  };
}
