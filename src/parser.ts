// ① 内容层：Markdown → ContentIR
// 纯函数、无 IO、无正则魔法之外的依赖，保证确定性。
import { ContentIR, Block } from './types';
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
