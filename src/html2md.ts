// 富文本粘贴：text/html → Markdown（v1.4b §26.4）
//
// 三条硬约束，每条都对应一个真实踩过的坑：
//
//   ① **纯字符串实现，不碰 DOM**（坑 26-a 的后果）。
//      用 DOMParser 写一版最省事，但那样服务端就跑不了、单测也测不到运行时的真实实现，
//      于是"测试通过、粘贴照样坏"。这里全部用正则 + 显式栈，两边同一份代码。
//
//   ② **先去样式化再转换**。Word 复制出来的 HTML 是几百层 `<span style="...">` 套娃，
//      不先剥掉，转出来的 md 里会夹着一堆空段落和孤立空格。
//
//   ③ **最后统一清洗不可见字符**（坑 26-b）。`&nbsp;` `\u200b` `\ufeff` 会被算进
//      字符集统计和分页估算里 —— 缺字报告里出现一个"看不见的字"，最难查。
/** 只留语义标签：其余（div/span/font/o:p/…）一律去标签留内容 */
const KEEP = /^(h[1-6]|p|br|hr|strong|b|em|i|code|pre|a|ul|ol|li|table|thead|tbody|tr|td|th|img|input|blockquote|del|s|sup|sub|mark)$/i;

/** 整段丢弃的标签（连同内容） */
const DROP = /^(style|script|xml|head|title|meta|link|iframe|object|embed|svg|math)$/i;

function decodeEntities(s: string): string {
  const safeChar = (cp: number) => (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '');
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => safeChar(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&amp;/gi, '&');
}

/** 坑 26-a：去掉样式化外壳。保留白名单标签，其余只留内容 */
function destyle(html: string): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[[\s\S]*?\]>/g, '')
    // 整段丢弃的标签：连内容一起删
    .replace(/<(style|script|xml|head|title|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*>/gi, '');
  // 逐个标签过一遍：白名单保留，div 之类换成块边界，其余剥掉
  s = s.replace(/<\/?([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g, (m, name: string, attrs: string) => {
    const closing = m[1] === '/';
    const tag = name.toLowerCase();
    if (DROP.test(tag)) return '';
    if (KEEP.test(tag)) return m;
    // div / section / article / figure 是块边界，删掉会把两段粘成一行
    if (/^(div|section|article|header|footer|main|figure|figcaption|aside|nav|address|center)$/.test(tag))
      return closing ? '\n\n' : '';
    if (tag === 'o:p' || tag === 'w:br') return closing ? '' : '\n';
    return '';
  });
  return s;
}

/** 表格单独处理：管道语法对内部空白极敏感，混在正文流程里必然出错 */
function convertTable(inner: string): string {
  const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => {
    const cells = [...r[1].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) =>
      inlineToMd(c[2]).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim());
    return cells;
  }).filter((r) => r.length);
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const fixed = rows.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? ''));
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(fixed[0]), `| ${fixed[0].map(() => '---').join(' | ')} |`, ...fixed.slice(1).map(line)].join('\n');
}

/** 行内：把行内语义标签换成 md 标记。此时只剩白名单标签，可以安全地逐条替换 */
function inlineToMd(s: string): string {
  let out = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, t: string) => '`' + t.replace(/`/g, '') + '`')
    .replace(/<(del|s)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
    .replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, '^$1^')
    .replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, '~$1~')
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, '==$1==')
    .replace(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*?\balt\s*=\s*["']([^"']*)["'][^>]*>/gi, '![$2]($1)')
    .replace(/<img\b[^>]*?\balt\s*=\s*["']([^"']*)["'][^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi, '![$1]($2)')
    .replace(/<img\b[^>]*>/gi, '');
  // 链接：文字里的标记已经转好，href 原样留着
  out = out.replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => {
    const t = text.trim();
    return t ? `[${t}](${href})` : '';
  });
  // 剩下的是未知标签：去标签留内容
  out = out.replace(/<[^>]+>/g, '');
  return decodeEntities(out);
}

/**
 * 切出每个 li 的**完整**内容（含它自己的嵌套列表）。
 *
 * 不能用 `/<li[^>]*>([\s\S]*?)<\/li>/` —— 非贪婪会停在第一个 `</li>`，
 * 于是 `<li>甲<ul><li>甲一</li></ul></li>` 被切成 `甲<ul><li>甲一`，
 * 子列表标签残缺、正文变成「甲甲一」。必须做深度计数。
 */
function splitListItems(inner: string): string[] {
  const out: string[] = [];
  const open = /<li\b[^>]*>/gi;
  const tokenRe = /<\/?li\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = open.exec(inner))) {
    const start = m.index + m[0].length;
    let depth = 1;
    let end = -1;
    tokenRe.lastIndex = start;
    let t: RegExpExecArray | null;
    while ((t = tokenRe.exec(inner))) {
      if (t[0][1] === '/') {
        depth--;
        if (!depth) { end = t.index; break; }
      } else if (!/\/>\s*$/.test(t[0])) {
        depth++;
      }
    }
    out.push(inner.slice(start, end < 0 ? inner.length : end));
    if (end < 0) break;
    open.lastIndex = end + 5;
  }
  return out;
}

/** 列表：按 li 的缩进层级还原（嵌套 <ul>/<ol> 必须走平衡匹配，支持 3+ 层嵌套） */
function convertList(inner: string, ordered: boolean, indent: number): string {
  const lines: string[] = [];
  let n = 0;
  // 先用 takeBalanced 把嵌套子列表整体摘出来，避免非贪婪正则截断 3 层及以上嵌套
  for (const body0 of splitListItems(inner)) {
    const subs: string[] = [];
    let body = '';
    let pos = 0;
    const subRe = /<(ul|ol)\b[^>]*>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = subRe.exec(body0))) {
      if (sm.index < pos) continue;
      const tag = sm[1].toLowerCase();
      const bal = takeBalanced(body0, sm.index, tag);
      if (!bal) continue;
      body += body0.slice(pos, sm.index);
      subs.push(convertList(bal.inner, tag === 'ol', indent + 1));
      pos = bal.end;
      subRe.lastIndex = bal.end;
    }
    body += body0.slice(pos);
    const task = body.match(/^[\s\S]*?<input\b[^>]*\btype\s*=\s*["']?checkbox["']?[^>]*>/i);
    let prefix = ordered ? `${n + 1}. ` : '- ';
    if (task) {
      const checked = /checked/i.test(task[0]);
      prefix = `- [${checked ? 'x' : ' '}] `;
      body = body.replace(/<input\b[^>]*>/gi, '');
    }
    const text = inlineToMd(body).replace(/\n+/g, ' ').trim();
    if (text) lines.push(`${'  '.repeat(indent)}${prefix}${text}`);
    n++;
    for (const sub of subs) if (sub.trim()) lines.push(sub);
  }
  return lines.join('\n');
}

/** 清洗：不可见字符 + 全角空格 + 行尾空白 + 连续空行（坑 26-b） */
function tidy(md: string): string {
  if (!md.trim()) return '';
  return md
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')   // 零宽 / BOM / 软连字符
    .replace(/\u00a0/g, ' ')                              // 残留的 nbsp
    .replace(/[ \t]+$/gm, '')                             // 行尾空白
    .replace(/\n{3,}/g, '\n\n')                           // 三行以上空行压成一行空行
    .replace(/^\s+|\s+$/g, '') + '\n';
}

/**
 * 平衡匹配：从 `start` 处的 `<tag>` 开始，找到同名的**闭合**标签。
 *
 * 为什么不能用 `/<ul[\s\S]*?<\/ul>/`（非贪婪）：嵌套列表的第一个 `</ul>`
 * 属于内层，非贪婪会停在那儿，于是外层 li 的尾部和后续 li 全被切到块外面 ——
 * 表现就是「甲甲一甲二」和凭空多出来的段落。深度计数是唯一正解。
 */
function takeBalanced(s: string, start: number, tag: string): { inner: string; end: number } | null {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let innerStart = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[1] === '/') {
      depth--;
      if (depth === 0) return { inner: s.slice(innerStart, m.index), end: re.lastIndex };
    } else {
      depth++;
      if (depth === 1) innerStart = re.lastIndex;
    }
  }
  return null;
}

const BLOCK_TAG = /^(table|ul|ol|h[1-6]|blockquote|pre|p|div|section|article|header|footer|main|figure|figcaption|aside|nav|address|center)$/;

/** 块级转换：返回块数组，由调用方决定怎么拼（顶层要 tidy，递归层不要） */
function convertBlocks(s: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let i = 0;
  const flush = () => {
    const t = inlineToMd(buf).trim();
    if (t) parts.push(t);
    buf = '';
  };
  while (i < s.length) {
    const rest = s.slice(i);
    const m = /^<([a-z][\w:-]*)\b[^>]*>/i.exec(rest);
    if (!m) { buf += s[i]; i++; continue; }
    const tag = m[1].toLowerCase();
    if (!BLOCK_TAG.test(tag)) { buf += m[0]; i += m[0].length; continue; }
    const bal = takeBalanced(s, i, tag);
    if (!bal) { buf += m[0]; i += m[0].length; continue; }
    flush();
    const inner = bal.inner;
    if (tag === 'table') parts.push(convertTable(inner));
    else if (tag === 'ul' || tag === 'ol') parts.push(convertList(inner, tag === 'ol', 0));
    else if (/^h[1-6]$/.test(tag)) parts.push(`${'#'.repeat(Number(tag[1]))} ${inlineToMd(inner).replace(/\n+/g, ' ').trim()}`);
    else if (tag === 'blockquote') {
      const body = convertBlocks(inner).join('\n\n');
      parts.push(body.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n'));
    } else if (tag === 'pre') parts.push('```\n' + decodeEntities(inner).replace(/^\n+|\n+$/g, '') + '\n```');
    else if (tag === 'p') parts.push(inlineToMd(inner).trim());
    else parts.push(...convertBlocks(inner));   // div 这类纯容器：往里递归
    i = bal.end;
  }
  flush();
  return parts;
}

/**
 * HTML → Markdown 主入口。
 * 块级顺序即语义：先剥样式（坑 26-a），再按块标签平衡匹配，最后清洗（坑 26-b）。
 */
export function htmlToMd(html: string): string {
  if (!html || !html.trim()) return '';
  const parts = convertBlocks(destyle(html));
  return tidy(parts.filter((p) => p && p.trim()).join('\n\n'));
}

/**
 * 给 Studio 用：把这一份实现的源码注入页面脚本。
 *
 * 为什么不是"前端再写一个简化版"：两份实现必然漂移，而漂移的表现是
 * 「单测全绿、用户粘贴照样坏」—— 本项目最不想要的那种测试。
 * 这里的顺序就是依赖顺序（常量 → 被调函数 → 入口）。
 * 注意：此清单内的函数必须保持完全自包含，不要引用外部模块 helper 或依赖 tsc 编译改名。
 */
export function htmlToMdSource(): string {
  return [
    `const KEEP = ${KEEP};`,
    `const DROP = ${DROP};`,
    decodeEntities.toString(),
    destyle.toString(),
    convertTable.toString(),
    inlineToMd.toString(),
    splitListItems.toString(),
    convertList.toString(),
    takeBalanced.toString(),
    `const BLOCK_TAG = ${BLOCK_TAG};`,
    convertBlocks.toString(),
    tidy.toString(),
    htmlToMd.toString(),
  ].join('\n');
}

/** 供测试引用：白名单常量本身也要能验证 */
export const KEEP_TAGS = KEEP;
