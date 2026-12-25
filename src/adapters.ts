// ⑥ 分发层：平台适配（真实产出，非占位）
import * as path from 'path';
import { VERSION } from './version';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest, AdaptResult, ListItem, Block } from './types';
import type { Plugin } from './plugin';
import { chartToSVG, chartHeight } from './chart/render';
import { splitStat, decideVariant } from './layout';

// 平台 id：核心 4 个 + 注册表扩展的 16 个（类型层面用 string 兼容动态注册）
export type Platform = 'xhs' | 'wechat' | 'x' | 'pdf' | string;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

import { supportedPlatforms as registryPlatforms } from './platforms/registry';
export function supportedPlatforms(): string[] {
  return registryPlatforms();
}

// ---------- 公众号：全内联样式 HTML，粘贴不丢格式 ----------

function isSafeImageUrl(url: string): boolean {
  const u = (url || '').trim();
  if (!u || /[\x00-\x1f]/.test(u)) return false;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(u)) return true;
  if (/^data:image\/svg\+xml;base64,/i.test(u)) return true;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(u);
  if (!m) return true;
  return m[1].toLowerCase() === 'http' || m[1].toLowerCase() === 'https';
}

// 嵌套列表：公众号里 ul/ol 能正确嵌套，直接生成真结构（比扁平缩进可靠）
function wechatList(
  tree: ListItem[] | undefined,
  flat: string[] | undefined,
  liStyle: string,
  accent = '',
  ordered = false,
): string {
  if (!tree || !tree.length) return (flat || []).map((it) => `<li style="${liStyle}">${it}</li>`).join('');
  const tag = ordered ? 'ol' : 'ul';
  const build = (from: number, depth: number): { html: string; next: number } => {
    let s = '';
    let open: string | null = null;
    let k = from;
    while (k < tree.length) {
      const it = tree[k];
      if (it.depth !== depth) break;
      if (open !== null) s += `${open}</li>`;
      // 任务列表：公众号不认 input[type=checkbox]，用字符代替
      const box = it.checked === undefined ? '' : `<span style="color:${accent};font-weight:700;">${it.checked ? '☑' : '☐'}</span> `;
      open = `<li style="${liStyle}">${box}${it.text}`;
      k++;
      if (k < tree.length && tree[k].depth > depth) {
        const sub = build(k, tree[k].depth);
        open += `<${tag} style="padding-left:24px;">${sub.html}</${tag}>`;
        k = sub.next;
      }
    }
    if (open !== null) s += `${open}</li>`;
    return { html: s, next: k };
  };
  const top = Math.min(...tree.map((t) => t.depth));
  return build(0, top).html;
}

// A5：行内内容的编码规则集中在 inline.ts（renderInline / htmlToPlain）。
// 这里只做「已是行内 HTML 的 Block.text → 纯文本」的最轻剥离：不反转义、不把 <br> 转换行，
// 因为微信纯文本备份/X 推文串要求与 stripTags 的历史字节完全一致（见 tests 断言）。
const stripTags = (t: string): string => t.replace(/<[^>]+>/g, '');

/**
 * 块 → 纯文本。
 *
 * 引用容器必须按子块摊平：不摊平就等于把引用里的表格、列表、代码整段丢掉 ——
 * 公众号纯文本备份和推文串都吃这条路径，丢内容是"看起来成功"的那种失败。
 */
export function blockPlain(bk: Block): string {
  if (bk.children?.length) return bk.children.map(blockPlain).join('\n\n');
  // 指令块：纯文本也要保留「数值 / 署名」这些结构，否则复制出去就只剩半句话
  if (bk.type === 'directive' && bk.directive) {
    const d = bk.directive;
    if (d.kind === 'stat') return [d.value + ' ' + stripTags(d.label), d.note].filter(Boolean).join('\n');
    if (d.kind === 'quote') return ['「' + stripTags(bk.text) + '」', d.value ? '—— ' + d.value : ''].filter(Boolean).join('\n');
    return [d.value, ...d.items.map((x, i) => `${i + 1}. ${stripTags(x)}`)].filter(Boolean).join('\n');
  }
  if (bk.type === 'deflist' && bk.defList) {
    let last: string | null = null;
    return bk.defList.map((it) => {
      const head = it.term !== last ? `${stripTags(it.term)}\n` : '';
      last = it.term;
      return `${head}   ${stripTags(it.def)}`;
    }).join('\n');
  }
  if (bk.type === 'footnotes' && bk.footnotes) {
    return ['注', ...bk.footnotes.map((n) => `${n.id} ${stripTags(n.text)}`)].join('\n');
  }
  if (bk.type === 'chart' && bk.chart) {
    const spec = bk.chart;
    const head = spec.options.title ? `【图】${spec.options.title}` : '【图】数据';
    const rows = spec.categories.map((cat, i) =>
      `${cat}: ${spec.series.map((s, j) => `${s.name} ${spec.values[j][i]}`).join('，')}`
    );
    return [head, ...rows].join('\n');
  }
  if (bk.type === 'image' && bk.image) {
    const cap = stripTags(bk.text || bk.image.alt || '').trim();
    return cap ? `[图] ${cap}` : '[图]';
  }
  if (bk.type === 'table' && bk.table) {
    // 纯文本没有表格，就按「列 | 列」逐行还原 —— 至少保住行列关系
    const row = (cells: string[]) => cells.map(stripTags).join(' | ');
    return [row(bk.table.head), ...bk.table.rows.map(row)].join('\n');
  }
  if (bk.listTree && bk.listTree.length) {
    return bk.listTree.map((it) => {
      const box = it.checked === undefined ? (bk.ordered ? '' : '· ') : (it.checked ? '☑ ' : '☐ ');
      return `${'  '.repeat(it.depth)}${box}${stripTags(it.text)}`;
    }).join('\n');
  }
  if (bk.type === 'code') return bk.text;
  return bk.items
    ? bk.items.map((x, i) => `${i + 1}. ${stripTags(x)}`).join('\n')
    : stripTags(bk.text);
}

export function adaptWechat(
  ir: ContentIR,
  plan: LayoutPlan,
  token: DesignToken,
  plugins: Plugin[] = [],
): { html: string; text: string } {
  const [s, , b] = token.type.scale;
  const style = {
    p: `font-size:${b}px;line-height:${token.type.lineHeight};color:${token.color.fg};margin:0 0 20px;`,
    h1: `font-size:${token.type.scale[4]}px;font-weight:700;line-height:1.35;color:${token.color.fg};margin:0 0 36px;`,
    h2: `font-size:${token.type.scale[3]}px;font-weight:700;line-height:1.4;color:${token.color.fg};border-left:8px solid ${token.color.accent};padding-left:24px;margin:0 0 32px;`,
    strong: `color:${token.color.accent};font-weight:700;`,
    code: `font-family:monospace;font-size:${b - 3}px;background:${token.color.surface};padding:2px 8px;border-radius:${token.radius}px;`,
    quote: `font-size:${b + 2}px;line-height:${token.type.lineHeight};border-left:8px solid ${token.color.accent};padding:16px 0 16px 36px;font-style:italic;margin:0 0 28px;`,
    pre: `background:${token.color.fg};color:${token.color.bg};padding:32px;border-radius:${token.radius}px;font-size:${s}px;line-height:1.6;font-family:monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 28px;`,
    li: `font-size:${b}px;line-height:${token.type.lineHeight};margin-bottom:14px;`,
    hr: `border:none;border-top:2px solid ${token.color.border};margin:28px 0;`,
    // 公众号不认 linear-gradient 的半高底线，退回"浅底色块"—— 效果差一点，但不会变成黄底黑字
    mark: `background:${token.color.accent}2e;color:inherit;padding:0 2px;`,
    sup: `font-size:.72em;line-height:0;position:relative;top:-.46em;vertical-align:baseline;`,
    sub: `font-size:.72em;line-height:0;position:relative;bottom:-.22em;vertical-align:baseline;`,
  };

  const parts: string[] = [];
  // 行内标记的"解转义 + 补内联样式"：公众号会剥掉 <style>，所有样式必须写进标签上。
  // v1.3 起多三条（高亮 / 上标 / 下标），否则复制出去会变成 `&lt;mark&gt;高亮&lt;/mark&gt;` 这种字符串 ——
  // 那是最糟的一种"支持"：预览里有、粘进编辑器就成乱码。
  // 行内标记补内联样式：公众号会剥掉 <style>，所有样式必须写进标签上。
  // 不再全局反转义 `&lt;` / `&gt;` / `&amp;` —— 避免把正文里的 `<div>` 或 `a < b` 变成活标签。
  const dec = (t: string): string => t
    .replace(/<strong>/g, `<strong style="${style.strong}">`)
    .replace(/<code class="inline">/g, `<code style="${style.code}">`)
    .replace(/<code>/g, `<code style="${style.code}">`)
    .replace(/<mark class="hl">/g, `<span style="${style.mark}">`)
    .replace(/<\/mark>/g, '</span>')
    .replace(/<sup>/g, `<sup style="${style.sup}">`)
    .replace(/<sub>/g, `<sub style="${style.sub}">`);
  // 单块渲染器：引用容器的子块要递归调用同一份实现。
  // 另写一套「引用里的表格怎么排」必然与这里漂移，最后就是一个平台两种长相。
  const emit = (variant: string, block: Block, safe: string): string => {
    const out: string[] = [];
    switch (variant) {
      case 'cover':
        out.push(`<section><h1 style="${style.h1}">${safe}</h1><hr style="border:none;border-top:6px solid ${token.color.accent};width:120px;margin:0 0 40px;"></section>`);
        break;
      case 'section':
        out.push(`<h2 style="${style.h2}">${safe}</h2>`);
        break;
      case 'numbered-list': {
        const startAttr = block.listStart && block.listStart > 1 ? ` start="${block.listStart}"` : '';
        out.push(`<ol${startAttr} style="padding-left:24px;">${wechatList(block.listTree, block.items, style.li, token.color.accent, true)}</ol>`);
        break;
      }
      case 'bullet-list':
        out.push(`<ul style="padding-left:24px;">${wechatList(block.listTree, block.items, style.li, token.color.accent, false)}</ul>`);
        break;
      case 'table': {
        if (block.table) {
          const t = block.table;
          const cell = `padding:12px 14px;vertical-align:top;`;
          const th = t.head.map((c, k) => `<th style="${cell}text-align:${t.align[k] || 'left'};font-weight:700;border-bottom:2px solid ${token.color.accent};font-size:${Math.round(s * 1.05)}px;letter-spacing:1px;">${c}</th>`).join('');
          const tb = t.rows.map((r) => `<tr>${r.map((c, k) => `<td style="${cell}text-align:${t.align[k] || 'left'};border-bottom:1px solid ${token.color.border};font-size:${Math.round(b * 0.86)}px;">${c}</td>`).join('')}</tr>`).join('');
          // 公众号里 table 是最稳的表格方案（flex 网格在部分客户端会被拍平）
          out.push(`<section style="margin:0 0 28px;overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:${Math.round(b * 0.86)}px;line-height:1.5;"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></section>`);
        }
        break;
      }
      case 'pull-quote':
        out.push(`<blockquote style="${style.quote}">${safe}</blockquote>`);
        break;
      case 'code-block':
        out.push(`<pre style="${style.pre}"><code>${block.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`);
        break;
      case 'divider':
        out.push(`<hr style="${style.hr}">`);
        break;
      // 分页符在分页平台由 layout 消费掉，根本不会出现在页里；
      // 这里兜底是为了万一有消费方直接按 blocks 遍历（长图端没有分页，跳过即可）
      case 'page-break':
        break;
      case 'chart-bar': case 'chart-line': case 'chart-timeline': case 'chart-pie': case 'chart-stacked-bar': {
        if (block.chart) {
          const w = token.canvas.width - 120;
          const h = chartHeight(block.chart, token);
          const svg = chartToSVG(block.chart, token, w, h);
          // 公众号内联 SVG；外容器固定宽度保证缩放
          out.push(`<section style="margin:0 0 28px;overflow:hidden;">${svg}<p style="font-size:${b - 4}px;color:${token.color.muted};text-align:center;margin:8px 0 0;">图：${esc(block.chart.options.title || block.chart.series.map((s) => s.name).join(' / '))}</p></section>`);
        }
        break;
      }
      case 'callout':
        out.push(`<blockquote style="background:${token.color.surface};border:1px solid ${token.color.border};border-top:6px solid ${token.color.accent};padding:32px;border-radius:${token.radius}px;font-size:${b}px;line-height:${token.type.lineHeight};margin:0 0 28px;">${safe}</blockquote>`);
        break;
      // 指令块：公众号不认 CSS 计数器与 ::before，所以序号/单位全部写成真元素
      case 'stat': {
        const d = block.directive!;
        const { num, unit } = splitStat(d.value);
        const unitHtml = unit ? `<span style="font-size:${Math.round(token.type.scale[5] * 0.55)}px;color:${token.color.accent};margin-left:6px;">${esc(unit)}</span>` : '';
        const note = d.note ? `<p style="font-size:${s}px;color:${token.color.muted};margin:10px 0 0;">${dec(d.note)}</p>` : '';
        out.push(`<section style="padding-top:20px;margin:0 0 32px;">`
          + `<p style="font-size:${Math.round(token.type.scale[5] * 1.35)}px;font-weight:700;line-height:1.05;color:${token.color.fg};margin:0;">${esc(num)}${unitHtml}</p>`
          + `<p style="font-size:${b}px;font-weight:700;line-height:1.55;color:${token.color.fg};margin:20px 0 0;">${dec(d.label)}</p>${note}</section>`);
        break;
      }
      case 'quote-hero': {
        const d = block.directive!;
        const cite = d.value ? `<p style="font-size:${b}px;line-height:1.5;color:${token.color.muted};margin:28px 0 0;">—— ${dec(d.value)}</p>` : '';
        out.push(`<section style="margin:0 0 32px;"><p style="font-size:${Math.round(b * 1.55)}px;line-height:1.5;font-weight:700;color:${token.color.fg};margin:0;">${safe}</p>${cite}</section>`);
        break;
      }
      case 'steps': {
        const d = block.directive!;
        const title = d.value ? `<p style="font-size:${Math.round(b * 0.8)}px;color:${token.color.accent};font-weight:700;letter-spacing:2px;margin:0 0 20px;">${dec(d.value)}</p>` : '';
        const lis = d.items.map((it, i) => `<li style="position:relative;list-style:none;padding-left:56px;margin:0 0 26px;">`
          + `<span style="position:absolute;left:0;top:2px;width:36px;height:36px;border-radius:50%;background:${token.color.accent};color:${token.color.bg};font-size:${s}px;line-height:36px;text-align:center;font-weight:700;">${String(i + 1).padStart(2, '0')}</span>`
          + `<span style="font-size:${b}px;line-height:${token.type.lineHeight};">${dec(it)}</span></li>`).join('');
        out.push(`<section style="margin:0 0 32px;">${title}<ol style="list-style:none;padding:0;margin:0;">${lis}</ol></section>`);
        break;
      }
      // 定义式列表：公众号里用「术语 + 缩进正文」表达（dl 会被编辑器拍平）
      case 'deflist': {
        const rows = (block.defList || []).map((it, i, arr) => {
          const first = i === 0 || arr[i - 1].term !== it.term;
          const head = first
            ? `<p style="font-size:${b}px;font-weight:700;line-height:1.5;color:${token.color.fg};margin:${i ? 24 : 0}px 0 8px;">${dec(it.term)}</p>`
            : '';
          return `${head}<p style="font-size:${Math.round(b * 0.94)}px;line-height:${token.type.lineHeight};color:${token.color.fg};margin:0 0 8px 28px;">${dec(it.def)}</p>`;
        }).join('');
        out.push(`<section style="margin:0 0 28px;">${rows}</section>`);
        break;
      }
      case 'image': {
        if (block.image) {
          const imgSrc = block.image.uri || block.image.src;
          const cap = safe ? `<figcaption style="font-size:${s}px;color:${token.color.muted};text-align:center;margin:8px 0 0;">${safe}</figcaption>` : '';
          if (isSafeImageUrl(imgSrc)) {
            out.push(`<figure style="margin:0 0 28px;text-align:center;"><img src="${esc(imgSrc)}" alt="${esc(block.image.alt)}" style="max-width:100%;height:auto;border-radius:${token.radius}px;">${cap}</figure>`);
          } else if (block.image.alt) {
            out.push(`<p style="${style.p}">[图] ${esc(block.image.alt)}</p>`);
          }
        }
        break;
      }
      // 文末注：一条一行，编号与正文上标对得上
      case 'footnotes': {
        const lis = (block.footnotes || []).map((n) =>
          `<p style="font-size:${s}px;line-height:1.6;color:${token.color.muted};margin:0 0 8px;padding-left:24px;">`
          + `<span style="color:${token.color.accent};font-weight:700;">${esc(n.id)}</span> ${dec(n.text)}</p>`).join('');
        out.push(`<section style="margin:28px 0 0;border-top:1px solid ${token.color.border};padding-top:16px;">`
          + `<p style="font-size:${s}px;letter-spacing:3px;color:${token.color.muted};margin:0 0 10px;">注</p>${lis}</section>`);
        break;
      }
      default:
        out.push(`<p style="${style.p}">${safe}</p>`);
    }
    return out.join('\n');
  };

  for (const slot of plan.pages.flat()) {
    const { variant, block } = slot;
    if (variant === 'quote-nest' && block.children?.length) {
      const inner = block.children.map((c) => emit(decideVariant(c, plugins), c, dec(c.text))).join('');
      parts.push(`<blockquote style="${style.quote}font-style:normal;">${inner}</blockquote>`);
      continue;
    }
    parts.push(emit(variant, block, dec(block.text)));
  }

  const html = parts.join('\n');
  const text = ir.blocks
    .map(blockPlain)
    .filter(Boolean)
    .join('\n\n');
  return { html, text };
}

// ---------- X / Twitter：按 X 计数规则拆推文串 ----------

export interface Tweet { index: number; text: string; weight: number }

// X 计数：CJK/emoji 算 2，链接固定 23，其余算 1
function xWeight(s: string): number {
  const urls = s.match(/https?:\/\/\S+/g) || [];
  const noUrl = s.replace(/https?:\/\/\S+/g, '');
  let w = urls.length * 23;
  for (const ch of noUrl) {
    const cp = ch.codePointAt(0) || 0;
    w += cp > 0xFFFF || /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 2 : 1;
  }
  return w;
}

export function adaptX(ir: ContentIR, maxWeight = 280): Tweet[] {
  const units: string[] = [];
  for (const b of ir.blocks) {
    if (b.type === 'divider') continue;
    // 图表块：X 不支持矢量图，转成可读的数据摘要（数值真实、不改写）
    if (b.type === 'chart' && b.chart) {
      const spec = b.chart;
      const head = spec.options.title ? `【图】${spec.options.title}` : '【图】数据';
      const rows = spec.categories.map((cat, i) =>
        `${cat}: ${spec.series.map((s, j) => `${s.name} ${spec.values[j][i]}`).join('，')}`
      );
      units.push([head, ...rows].join('\n'));
      continue;
    }
    // 指令块：数值与署名不能丢，否则推文里只剩一句没有主语的话
    if (b.type === 'directive' && b.directive) {
      const d = b.directive;
      const plain = (t: string) => t.replace(/<[^>]+>/g, '');
      if (d.kind === 'stat') units.push(`${d.value} ${plain(d.label)}${d.note ? `（${d.note}）` : ''}`);
      else if (d.kind === 'quote') units.push(`「${plain(b.text)}」${d.value ? ` —— ${d.value}` : ''}`);
      else {
        if (d.value) units.push(d.value);
        d.items.forEach((it, i) => units.push(`${i + 1}. ${plain(it)}`));
      }
      continue;
    }
    // 结构化块统一走 blockPlain，避免表格 / 定义列表 / 脚注 / 图片在顶层推文串里静默消失
    if (b.type === 'table' || b.type === 'deflist' || b.type === 'footnotes' || b.type === 'image') {
      const p = blockPlain(b);
      if (p) units.push(p);
      continue;
    }
    // 引用容器没有 text，只能摊平子块 —— 否则引用里的内容在推文串里整段消失
    const plain = b.children?.length ? blockPlain(b) : b.text.replace(/<[^>]+>/g, '');
    if (b.listTree?.length) {
      const counters: number[] = [];
      b.listTree.forEach((it) => {
        const box = it.checked === undefined ? '' : (it.checked ? '☑ ' : '☐ ');
        let marker = '•';
        if (b.ordered) {
          counters.length = it.depth + 1;
          const start = it.depth === 0 && counters[0] === undefined ? (b.listStart || 1) : undefined;
          counters[it.depth] = start !== undefined ? start : (counters[it.depth] || 0) + 1;
          marker = `${counters[it.depth]}.`;
        }
        units.push(`${'  '.repeat(it.depth)}${marker} ${box}${stripTags(it.text)}`);
      });
    } else if (b.items) {
      b.items.forEach((it, i) => units.push(`${b.ordered ? `${(b.listStart || 1) + i}.` : '•'} ${it.replace(/<[^>]+>/g, '')}`));
    } else if (plain) {
      // 按句号/问号/换行切分，避免一条推文塞太长
      units.push(...plain.split(/(?<=[。！？!?\n])/).filter((u) => u.trim()));
    }
  }

  // 把超长单元切成不破坏 URL 的原子片段（URL 视作整体，避免把链接拦腰截断）
  const splitKeepingUrls = (s: string): string[] => {
    const out: string[] = [];
    const re = /https?:\/\/\S+/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out.push(...Array.from(s.slice(last, m.index)));
      out.push(m[0]);
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(...Array.from(s.slice(last)));
    return out;
  };

  const tweets: Tweet[] = [];
  let buf = '';
  const flush = () => {
    if (buf.trim()) {
      tweets.push({ index: tweets.length + 1, text: buf.trim(), weight: xWeight(buf.trim()) });
      buf = '';
    }
  };
  for (const u of units) {
    if (xWeight(buf + (buf ? '\n' : '') + u) > maxWeight) {
      flush();
      if (xWeight(u) > maxWeight) {
        let cur = '';
        for (const piece of splitKeepingUrls(u)) {
          if (cur && xWeight(cur + piece) > maxWeight) {
            tweets.push({ index: tweets.length + 1, text: cur, weight: xWeight(cur) });
            cur = '';
          }
          if (!cur && xWeight(piece) > maxWeight) {
            tweets.push({ index: tweets.length + 1, text: piece, weight: xWeight(piece) });
          } else {
            cur += piece;
          }
        }
        buf = cur;
      } else {
        buf = u;
      }
    } else {
      buf += (buf ? '\n' : '') + u;
    }
  }
  flush();
  return tweets;
}

// ---------- 统一分发 ----------

// 统一分发：委托平台注册表（施工图 §4.5）
// 平台实现在 src/platforms/，此处只转发 —— dispatch 主逻辑不再有 case 分支
import { dispatch as registryDispatch } from './platforms/registry';

export async function dispatch(
  platform: Platform,
  ir: ContentIR,
  plan: LayoutPlan,
  token: DesignToken,
  outDir: string,
  onStage?: (stage: string, detail: string) => void
): Promise<AdaptResult> {
  return registryDispatch(platform, { ir, plan, token, outDir, onStage });
}

export function buildManifest(
  opts: { theme: string; platform: string; source?: string },
  outputs: AdaptResult['outputs'],
  detail?: Record<string, unknown>
): RenderManifest {
  return {
    engine: 'TypoForge',
    version: VERSION,
    theme: opts.theme,
    platform: opts.platform,
    input: opts.source || 'stdin',
    deterministic: true,
    outputs: outputs.map((o) => ({
      file: path.relative(process.cwd(), o.file),
      width: o.width ?? 0,
      height: o.height ?? 0,
    })),
    generatedAt: new Date(0).toISOString(),
    note: `零 AI / 纯规则 / 平台 ${opts.platform}${detail ? ' / ' + JSON.stringify(detail) : ''}`,
  };
}
