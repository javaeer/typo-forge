// ①a 行内引擎：Markdown 行内语法的唯一实现
//
// 这一段是整个解析器最容易写错的地方，因为它有**严格的顺序依赖**：
//   code span 必须最先切出来，否则 `**not bold**` 会被当成粗体；
//   autolink 必须在转义之前，否则 <https://x> 里的 < 已经变成 &lt;；
//   转义保护的 \* 必须晚于 code span，否则 code 里的反斜杠会被当成转义符。
// 上面每一条都是先写错过一次才定下来的（见施工图 §15.3）。

// 占位符：用私用区字符，正文里不可能出现，避免和用户内容撞车
const PH_OPEN = '\uE000';
const PH_CLOSE = '\uE001';

class Store {
  private items: string[] = [];
  put(html: string): string {
    this.items.push(html);
    return `${PH_OPEN}${this.items.length - 1}${PH_CLOSE}`;
  }
  restore(s: string): string {
    // 占位符不会嵌套产生新占位符，一轮替换足够
    return s.replace(new RegExp(`${PH_OPEN}(\\d+)${PH_CLOSE}`, 'g'), (_, i) => this.items[Number(i)]);
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 已有实体不二次转义：AT&amp;T 不能变成 AT&amp;amp;T
function escapeKeepEntities(s: string): string {
  return s
    .replace(/&(?!#\d+;|#x[0-9a-fA-F]+;|[a-zA-Z][a-zA-Z0-9]{1,31};)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

// 行内代码：`x` 或 `` x ` y ``（反引号数量必须成对）
function takeCodeSpans(src: string, store: Store): string {
  return src.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks: string, body: string) => {
    // CommonMark：首尾各去掉一个空格（如果都有且不全为空格），让 `` ` `` 能表示一个反引号
    let t = body;
    if (/^ .* $/.test(t) && t.trim() !== '') t = t.slice(1, -1);
    return store.put(`<code class="inline">${escapeHtml(t)}</code>`);
  });
}

// 链接与行内图：共用一套「方括号 + 圆括号」扫描
// 不用一条巨型正则，是因为要正确处理 alt/文字里嵌套的方括号
function findClose(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === open) depth++;
    else if (s[i] === close) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// 拆 "[文字](目标 "标题")" → 三段
// 注意：takeLinks 运行在 HTML 转义之后，所以 <...> 到这里已是 &lt;...&gt;。
// 支持 <含空格路径> 与未包裹的含空格路径；无空格路径输出逐字节不变。
function splitTarget(raw: string): { url: string; title?: string } {
  const t = raw.trim();
  const unwrap = (s: string) => s
    .replace(/^(?:&lt;|<)/, '')
    .replace(/(?:&gt;|>)$/, '')
    .replace(/&amp;/g, '&');
  const m = t.match(/^(&lt;.*?&gt;|<[^>]+>|\S+)\s+"([^"]*)"$/);
  if (m) return { url: unwrap(m[1]), title: m[2] };
  if (t.startsWith('&lt;') || t.startsWith('<')) {
    const open = t.startsWith('&lt;') ? '&lt;' : '<';
    const close = t.startsWith('&lt;') ? '&gt;' : '>';
    const end = t.indexOf(close, open.length);
    if (end > 0) return { url: unwrap(t.slice(0, end + close.length)) };
  }
  return { url: unwrap(t) };
}

// S5：链接协议白名单 —— 只放行 http/https/mailto/tel、页内锚点与相对路径。
// javascript: / data: / vbscript: / file: 等一律不生成 <a>，退化为「文字（url）」。
const SAFE_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);
function isSafeHref(url: string): boolean {
  const u = url.trim();
  if (!u) return false;
  if (/[\x00-\x1f]/.test(u)) return false;
  if (u.startsWith('#')) return true;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(u);
  if (!m) return true;                       // 无协议：相对路径 / 协议相对 //host
  return SAFE_SCHEMES.has(m[1].toLowerCase());
}

function takeLinks(src: string, store: Store): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
    const isImg = ch === '!' && src[i + 1] === '[';
    if (ch !== '[' && !isImg) { out += ch; i++; continue; }
    const openIdx = isImg ? i + 1 : i;
    const labelEnd = findClose(src, openIdx + 1, '[', ']');
    if (labelEnd < 0 || src[labelEnd + 1] !== '(') { out += ch; i++; continue; }
    // 从 "(" 之后开始扫：从 "(" 本身开始会把深度先加到 2，永远配不平
    const targetEnd = findClose(src, labelEnd + 2, '(', ')');
    if (targetEnd < 0) { out += ch; i++; continue; }
    const label = src.slice(openIdx + 1, labelEnd);
    const { url, title } = splitTarget(src.slice(labelEnd + 2, targetEnd));
    if (!url) { out += ch; i++; continue; }
    // 标签自身还要走一遍行内规则（链接文字里的粗体/代码是合法的）
    const inner = renderInline(label, { skipLinks: true });
    if (isImg) {
      if (isSafeHref(url)) {
        // 行内图：先落 data-src 占位，编译期由 resolveImages 换成 data URI，
        // 这样渲染层仍是纯函数，不会在出图时才去摸磁盘
        out += store.put(
          `<img class="inline-img" data-src="${escapeAttr(url)}" src="${escapeAttr(url)}" alt="${escapeAttr(label)}"${title ? ` title="${escapeAttr(title)}"` : ''}>`,
        );
      } else {
        out += store.put(`${inner}（${escapeHtml(url)}）`);
      }
    } else if (isSafeHref(url)) {
      out += store.put(
        `<a href="${escapeAttr(url)}"${title ? ` title="${escapeAttr(title)}"` : ''}>${inner}</a>`,
      );
    } else {
      // 危险协议：不生成 <a>，保留可见文字并把目标原样展示（可读、不可执行）
      out += store.put(`${inner}（${escapeHtml(url)}）`);
    }
    i = targetEnd + 1;
  }
  return out;
}

// <https://x> / <mailto:a@b> —— 必须在 HTML 转义之前抓
function takeAutolinks(src: string, store: Store): string {
  return src.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, url: string) =>
    store.put(`<a href="${escapeAttr(url)}">${escapeHtml(url.replace(/^mailto:/, ''))}</a>`),
  );
}

/**
 * 裸 URL 自动链接（施工图 §24 批次 A）。
 *
 * 顺序要求（坑 24-a）：必须在 code span 切分**之后**、链接解析**之后**。
 * 前者是因为 `https://x` 写进行内代码时不该变链接；后者是因为 `[文字](url)` 里的
 * url 已经变成占位符，不会被这里二次处理。
 *
 * 尾部的 `*` `~` 也要排除：`**https://x**` 里 URL 不能把强调符吞进去。
 */
function takeBareUrls(src: string, store: Store): string {
  return src.replace(
    /https?:\/\/[^\s<>"'）)】」》，。；：！？、*~\\]+/g,
    (raw: string) => {
      // 句末标点不算 URL 的一部分：`详见 https://x.com。` 里那个句号属于句子
      const m = raw.match(/[.,;:!?]+$/);
      const url = m ? raw.slice(0, -m[0].length) : raw;
      const tail = m ? m[0] : '';
      if (!/^https?:\/\/./.test(url)) return raw;
      return store.put(`<a href="${escapeAttr(url)}">${escapeHtml(url)}</a>`) + tail;
    },
  );
}

interface InlineOpts {
  skipLinks?: boolean;
  skipEmphasis?: boolean;
}

export function renderInline(source: string, opts: InlineOpts = {}): string {
  const store = new Store();
  let s = source;

  // 1. 行内代码 —— 最高优先级，里面的东西一律不解释
  s = takeCodeSpans(s, store);

  // 2. autolink
  s = takeAutolinks(s, store);

  // 3. 反斜杠转义：把 \* 这类先藏起来，免得被当成语法
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~|"'])/g, (_, c: string) => store.put(escapeHtml(c)));

  // 4. 转义 HTML（已有实体不再转义）
  s = escapeKeepEntities(s);

  // 5. 链接与行内图
  if (!opts.skipLinks) {
    s = takeLinks(s, store);
    // 5.5 裸 URL：放在链接之后（`[文字](url)` 已成占位符），代码块早已在步骤 1 被摘走
    s = takeBareUrls(s, store);
  }

  // 5.8 脚注引用 [^1] → 上标（v1.4b 批次 C）。
  // 放在 takeLinks 之后：`[^1]` 后面没有 `(`，本来就不会被当链接，
  // 但放前面会让 `[` 先被链接扫描吃掉一半。
  // 标签原样显示（一般就是数字）：不维护全局编号表，就不会出现"编号与定义对不上"。
  s = s.replace(/\[\^([^\]\s]{1,40})\]/g, '<sup class="fn">$1</sup>');

  // 6. 强调：粗斜 → 粗 → 斜 → 删除线 → 高亮 → 上标 → 下标
  //
  // 这一段的顺序是硬约束（坑 24-b）：`~~` 必须早于单 `~`，否则 `~~删掉~~` 会先被
  // 下标规则啃成 `<sub>删掉</sub>`；`==` 必须晚于 `**`，否则 `**a==b**` 的边界会错位。
  if (!opts.skipEmphasis) {
    s = s
      .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(?=\S)([\s\S]*?\S)\*/g, '<em>$1</em>')
      // _ 与 __ 在词内不生效：snake_case_name 不能被吃成斜体
      .replace(/(^|[^\w])___(?=\S)([\s\S]*?\S)___(?!\w)/g, '$1<strong><em>$2</em></strong>')
      .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
      // 高亮：==x==。两条断言都是为了别把比较运算吃进来：
      // 前面不能是 = 或字母数字（`a==b` 是代码不是高亮），后面必须紧跟非空白（`a == b` 同理）。
      .replace(/(?<![=\w])==(?=\S)([^\s=](?:[\s\S]*?\S)?)==(?!=)/g, '<mark class="hl">$1</mark>')
      // 上标 x^2^：内容不跨空格，否则 `1 ^ 2 ^ 3` 这种写法会变成上标
      .replace(/\^(?=\S)([^\s^]+?)\^/g, '<sup>$1</sup>')
      // 下标 H~2~O：前面的 ~ 不能是空白也不能是另一个 ~（那是删除线），尾部同样排除
      .replace(/(?<![~\s])~(?=\S)([^\s~]+?)~(?!~)/g, '<sub>$1</sub>');
  }

  return store.restore(s);
}

// 段落拼接：中文之间直接接（软换行不该留空格），中英之间补一个空格
// —— 这一条是修 hello\nworld → helloworld 那个硬伤：
//    只判断「两边都是 CJK」才直连，中文接英文、英文接中文都要空格，
//    否则「中文English」这种粘连在卡片上比换行还难看。
const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;
export function joinSoftLines(lines: string[]): string {
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!out.length) { out.push(line); continue; }
    const prev = out[out.length - 1];
    if (!line) continue;
    const bothCjk = CJK.test(prev.slice(-1)) && CJK.test(line.slice(0, 1));
    const needsSpace = !bothCjk && !/\s$/.test(prev);
    out[out.length - 1] = needsSpace ? `${prev} ${line}` : prev + line;
  }
  return out.join('');
}

// 硬换行：行尾两个空格或反斜杠 → <br>
export function hasHardBreak(line: string): boolean {
  return /( {2,}|\\)$/.test(line);
}

// 块级文本 → 可编辑纯文本（回写/大纲用）：把行内标记还原成源码的样子
export function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/(p|li|h\d)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();
}
