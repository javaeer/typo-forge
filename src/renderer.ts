// ⑤ 渲染层：HTML 生成 + Playwright 截图 + 防溢出重试
// 核心保证：同输入同输出、零乱码、零溢出。
import { chromium, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { LayoutSlot, DesignToken, LayoutRecipe, ListItem } from './types';
import { chartToSVG, chartHeight } from './chart/render';
import { defaultRecipe, densityMultiplier } from './design/recipe';
import { imageBox, splitStat, statMetrics, quoteMetrics, stepsMetrics, tableMetrics } from './layout';
import { paperCSS } from './design/paper';
import { fontStack } from './design/fonts';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 将 IR 文本里我们生成的安全标签还原（parser 已转义原文）
export function safeHtml(s: string): string {
  return s
    .replace(/&lt;strong&gt;(.+?)&lt;\/strong&gt;/g, '<strong>$1</strong>')
    .replace(/&lt;code&gt;(.+?)&lt;\/code&gt;/g, '<code class="inline">$1</code>');
}

// 封面标识 HTML：从配方 coverMark 派生（editorial 默认 solid-bar = 原样）
function coverMark(mark: LayoutRecipe['ornament']['coverMark']): string {
  switch (mark) {
    case 'solid-bar': return '<div class="cover-rule"></div>';
    case 'dot': return '<div class="cover-dot"></div>';
    case 'number': return '<div class="cover-num">01</div>';
    case 'none': return '';
  }
}

/**
 * 列表：按 depth 递归成嵌套 <ol>/<ul>。
 * 为什么不用「扁平 + 缩进」：有序列表的子级必须重新从 01 数起，
 * 而 CSS 计数器只能靠新的 <ol> 边界重置 —— 扁平结构做不出这件事。
 */
function nestList(tree: ListItem[], from: number, depth: number, tag: 'ol' | 'ul', cls: string): { html: string; next: number } {
  let out = '';
  let li: string | null = null;
  let i = from;
  while (i < tree.length) {
    const it = tree[i];
    if (it.depth < depth) break;
    if (it.depth > depth) break;
    if (li !== null) out += `${li}</li>`;
    const box = it.checked === undefined ? '' : `<span class="task">${it.checked ? '☑' : '☐'}</span>`;
    li = `<li>${box}${it.text}`;
    i++;
    if (i < tree.length && tree[i].depth > depth) {
      const sub = nestList(tree, i, tree[i].depth, tag, cls);
      li += sub.html;
      i = sub.next;
    }
  }
  if (li !== null) out += `${li}</li>`;
  return { html: `<${tag} class="${cls}">${out}</${tag}>`, next: i };
}

function renderListBlock(block: LayoutSlot['block'], cls: string): string {
  const tag = block.ordered ? 'ol' : 'ul';
  // 跨页续排：CSS 计数器不认 HTML 的 start 属性，只能靠 counter-reset 把起点往前推
  const start = block.listStart && block.listStart > 1 ? ` style="counter-reset:n ${block.listStart - 1}"` : '';
  const tree = block.listTree;
  if (tree && tree.length) {
    const top = Math.min(...tree.map((t) => t.depth));
    const inner = nestList(tree, 0, top, tag, cls).html;
    // 只在真正的顶层标签上挂 counter-reset
    return start ? inner.replace(new RegExp(`^<${tag} class="${cls}">`), `<${tag} class="${cls}"${start}>`) : inner;
  }
  // 兼容没有 listTree 的旧 IR（插件/外部构造的块）
  return `<${tag} class="${cls}"${start}>${(block.items || []).map((it) => `<li>${it}</li>`).join('')}</${tag}>`;
}

export function renderSlot(slot: LayoutSlot, token?: DesignToken, scale = 1): string {
  const { variant, block } = slot;
  // 图表块：确定性 SVG 直出，宽度=内容区宽，高度与估算同源
  if (variant.startsWith('chart-') && block.chart && token) {
    const w = Math.round((token.canvas.width - token.space.cardPadding * 2) * scale);
    const h = Math.round(chartHeight(block.chart, token) * scale);
    const svg = chartToSVG(block.chart, token, w, h);
    return `<div class="slot chart-slot">${svg}</div>`;
  }
  // 图片块：盒子尺寸与 estimateHeight 同源（imageBox），宽度吃满内容区
  if (variant === 'image' && block.image && block.image.uri && token) {
    const img = block.image;
    const box = imageBox(img, token);
    const w = Math.round(box.width * scale), h = Math.round(box.height * scale);
    const cap = block.text ? `<figcaption>${safeHtml(block.text)}</figcaption>` : '';
    return `<div class="slot img-slot"><figure><img src="${img.uri}" width="${w}" height="${h}" alt="${esc(img.alt)}">${cap}</figure></div>`;
  }
  // 指令块：大数字 / 金句 / 步骤 —— 结构与度量都和估算同源
  if (variant === 'stat' && block.directive) {
    const { num, unit } = splitStat(block.directive.value);
    const unitHtml = unit ? `<span class="stat-unit">${esc(unit)}</span>` : '';
    const note = block.directive.note ? `<p class="stat-note">${safeHtml(block.directive.note)}</p>` : '';
    return `<div class="slot stat-slot"><div class="stat-box">`
      + `<div class="stat-value"><span class="stat-num">${esc(num)}</span>${unitHtml}</div>`
      + `<p class="stat-label">${safeHtml(block.directive.label)}</p>${note}</div></div>`;
  }
  if (variant === 'quote-hero' && block.directive) {
    const cite = block.directive.value ? `<cite>${safeHtml(block.directive.value)}</cite>` : '';
    const body = safeHtml(block.text).replace(/\n/g, '<br>');
    return `<div class="slot quote-hero"><blockquote><p>${body}</p>${cite}</blockquote></div>`;
  }
  if (variant === 'steps' && block.directive) {
    const title = block.directive.value ? `<div class="steps-title">${safeHtml(block.directive.value)}</div>` : '';
    const items = block.directive.items.map((it) => `<li>${safeHtml(it)}</li>`).join('');
    return `<div class="slot steps-slot">${title}<ol class="steps">${items}</ol></div>`;
  }
  // 表格块：结构决定版式（和图片/图表一样，没语义标注也绝不能退化成段落）
  if (variant === 'table' && block.table && token) {
    const t = block.table;
    const th = t.head
      .map((c, k) => `<th style="text-align:${t.align[k] || 'left'}">${c}</th>`)
      .join('');
    const rows = t.rows
      .map((r) => `<tr>${r.map((c, k) => `<td style="text-align:${t.align[k] || 'left'}">${c}</td>`).join('')}</tr>`)
      .join('');
    return `<div class="slot table-slot"><table><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  const mark = token ? (token.recipe || defaultRecipe()).ornament.coverMark : 'solid-bar';
  switch (variant) {
    case 'cover':
      return `<div class="slot cover"><div class="kicker">FEATURE / 专题</div><h1>${safeHtml(block.text)}</h1>${coverMark(mark)}</div>`;
    case 'section':
      return `<div class="slot section"><span class="sec-num"></span><h2>${safeHtml(block.text)}</h2></div>`;
    case 'numbered-list':
      return `<div class="slot">${renderListBlock(block, 'num-list')}</div>`;
    case 'bullet-list':
      return `<div class="slot">${renderListBlock(block, 'bul-list')}</div>`;
    case 'pull-quote': {
      // 引用里的多个段落必须各自成段：text 里的 \n 在 HTML 里只是一片空白，
      // 两段会粘成一句，读起来像是换了个人写的
      const paras = block.text.split('\n');
      const inner = paras.length === 1 ? safeHtml(block.text) : paras.map((p) => `<p>${p}</p>`).join('');
      return `<div class="slot"><blockquote>${inner}</blockquote></div>`;
    }
    case 'code-block':
      return `<div class="slot"><pre><code>${esc(block.text)}</code></pre></div>`;
    case 'divider':
      return `<div class="slot"><hr class="divider"></div>`;
    case 'callout':
      return `<div class="slot"><div class="callout">${safeHtml(block.text)}</div></div>`;
    default:
      return `<div class="slot"><p>${safeHtml(block.text)}</p></div>`;
  }
}

// 从配方生成"结构装饰"override CSS（施工图 §三/§4.1）
// 策略：基础 CSS 保持 editorial 等价（默认路径字节一致），非默认配方追加覆盖规则，
// 覆盖规则改变 DOM 装饰结构（标题线/列表符号/圆角/栅格/页眉页脚），真正换版式而非换色。
function ornamentOverride(recipe: LayoutRecipe, token: DesignToken): string {
  const { headingRule, ruleWeight, coverMark, listMarker, corner } = recipe.ornament;
  const A = token.color.accent;
  const s = token.type.scale[0];
  const b = token.type.scale[2];
  const title = token.type.scale[5];
  const parts: string[] = [];

  // 密度档：行高与段距是 CSS 字面量（字阶/内边距已由 override 层缩放），只能用覆盖规则表达
  const d = densityMultiplier(recipe.density);
  if (Math.abs(d.lineHeightMul - 1) > 0.001 || Math.abs(d.slotGapMul - 1) > 0.001) {
    const lh = (token.type.lineHeight * d.lineHeightMul).toFixed(2);
    parts.push(`p,.num-list li,.bul-list li,blockquote,.callout{line-height:${lh}}`);
    parts.push(`.slot{margin-bottom:${Math.round(token.space.unit * 3.5 * d.slotGapMul)}px}`);
  }

  // 标题装饰线（覆盖基础 h2 的 left-bar）
  if (headingRule === 'underline')
    parts.push(`h2{border-left:0;border-bottom:${ruleWeight}px solid ${A};padding:0 0 12px;letter-spacing:2px;}`);
  else if (headingRule === 'overline')
    parts.push(`h2{border-left:0;border-top:${ruleWeight}px solid ${A};padding:12px 0 0;letter-spacing:3px;}`);
  else if (headingRule === 'none')
    parts.push(`h2{border-left:0;padding-left:0;color:${A};letter-spacing:4px;}`);
  // left-bar 沿用基础 CSS，无需覆盖

  // 封面标识（基础是 .cover-rule，非 solid-bar 时隐藏并启用新元素）
  if (coverMark === 'dot')
    parts.push(`.cover-rule{display:none}.cover-dot{width:24px;height:24px;border-radius:50%;background:${A};margin-top:48px;}`);
  else if (coverMark === 'number')
    parts.push(`.cover-rule{display:none}.cover-num{font-size:${title}px;color:${A};font-weight:700;margin-top:32px;letter-spacing:6px;}`);
  else if (coverMark === 'none')
    parts.push(`.cover-rule{display:none}`);

  // 列表符号
  if (listMarker === 'dash')
    parts.push(`.num-list li::before{content:"—";font-size:${b}px;font-family:inherit;}`);
  else if (listMarker === 'bullet')
    parts.push(`.num-list li::before{content:"●";font-size:${s}px;font-family:inherit;}`);
  else if (listMarker === 'bracket')
    parts.push(`.num-list li::before{content:"[" counter(n) "]";font-family:monospace;}`);

  // 圆角语言
  if (corner === 'square')
    parts.push(`pre,.callout,code.inline{border-radius:0}`);
  else if (corner === 'cut')
    parts.push(`pre,.callout{border-radius:0;clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px));}`);

  // 栅格：columns>1 时给内容区加可见的栅格背景线（结构性差异）
  if (recipe.grid.columns > 1) {
    const cols = recipe.grid.columns;
    parts.push(`.content{background-image:repeating-linear-gradient(to right,transparent,transparent calc(${100 / cols}% - 1px),${token.color.border} calc(${100 / cols}% - 1px),${token.color.border} ${100 / cols}%);}`);
  }

  // 页眉页脚布局
  if (recipe.chromeLayout === 'none')
    parts.push(`.chrome,.footer{display:none}`);
  else if (recipe.chromeLayout === 'sidebar')
    parts.push(`.chrome{top:50%;transform:rotate(-90deg);transform-origin:left top;left:20px}.footer{border-top:0;border-left:1px solid ${token.color.border};padding:0 0 0 12px}`);

  return parts.length ? `\n    /* recipe override: ${recipe.archetype}/${recipe.density} */\n    ${parts.join('\n    ')}` : '';
}

// 判断配方是否等于默认（editorial/normal），决定是否需要覆盖
function isDefaultRecipe(recipe?: LayoutRecipe): boolean {
  if (!recipe) return true;
  return recipe.archetype === 'editorial' && recipe.density === 'normal';
}

// 指令块样式：按本页实际出现的种类注入（没有指令的文档，字节一个也不多）
// 所有尺寸取自 layout 的 metrics —— 估算与实绘同一个数，改字号只改一处
function directiveCSS(slots: LayoutSlot[], token: DesignToken, scale: number, sansStack: string): string {
  const kinds = new Set(slots.map((s) => s.block.directive?.kind).filter(Boolean));
  if (!kinds.size) return '';
  const px = (n: number) => Math.round(n * scale);
  const A = token.color.accent;
  const out: string[] = [];

  if (kinds.has('stat')) {
    const m = statMetrics(token);
    out.push(`
    .stat-box { padding-top:${px(m.padTop)}px; }
    .stat-value { display:flex; align-items:baseline; font-family:${sansStack}; font-weight:700;
      line-height:${m.numLH}; color:${token.color.fg}; letter-spacing:-2px; }
    .stat-num { font-size:${px(m.numSize)}px; }
    .stat-unit { font-size:${px(m.unitSize)}px; margin-left:6px; color:${A}; letter-spacing:0; }
    .stat-label { margin-top:${px(m.gapTop)}px; font-size:${px(m.labelSize)}px; line-height:${m.labelLH};
      font-weight:700; color:${token.color.fg}; }
    .stat-note { margin-top:${px(m.gapNote)}px; font-size:${px(m.noteSize)}px; line-height:${m.noteLH};
      color:${token.color.muted}; letter-spacing:.3px; }`);
  }
  if (kinds.has('quote')) {
    const m = quoteMetrics(token);
    out.push(`
    .quote-hero blockquote { border-left:0; padding:${px(m.padTop)}px 0 0; font-style:normal; }
    .quote-hero p { font-size:${px(m.size)}px; line-height:${m.lh}; font-weight:700;
      letter-spacing:.5px; color:${token.color.fg}; text-wrap:balance; }
    .quote-hero cite { display:block; margin-top:${px(m.citeGap)}px; font-size:${px(m.citeSize)}px;
      line-height:1.5; color:${token.color.muted}; font-style:normal; }
    .quote-hero cite::before { content:"—— "; color:${A}; font-weight:700; }`);
  }
  if (kinds.has('steps')) {
    const m = stepsMetrics(token);
    out.push(`
    .steps { list-style:none; counter-reset:st; }
    .steps-title { font-family:${sansStack}; font-size:${px(m.titleSize)}px; line-height:1.5; color:${A};
      font-weight:700; letter-spacing:2px; margin-bottom:${px(m.titleGap)}px; }
    .steps li { counter-increment:st; position:relative; padding:0 0 ${px(m.gap)}px ${px(m.marker + 20)}px;
      font-size:${px(m.size)}px; line-height:${m.lh}; }
    .steps li:last-child { padding-bottom:0; }
    .steps li::before { content:counter(st,decimal-leading-zero); position:absolute; left:0; top:2px;
      width:${px(m.marker)}px; height:${px(m.marker)}px; border-radius:50%; background:${A};
      color:${token.color.bg}; font-family:${sansStack}; font-size:${px(m.markerSize)}px;
      font-weight:700; line-height:${px(m.marker)}px; text-align:center; }
    .steps li::after { content:""; position:absolute; left:${Math.round(px(m.marker) / 2 - 1)}px;
      top:${px(m.marker + 8)}px; bottom:${px(m.gap - 10)}px; width:2px; background:${token.color.border}; }
    .steps li:last-child::after { display:none; }`);
  }
  return out.join('');
}

export function buildHTML(slots: LayoutSlot[], token: DesignToken, pageNo: number, total: number, scale: number): string {
  const body = slots.map((s) => renderSlot(s, token, scale)).join('\n');
  const hasImage = slots.some((x) => x.variant === 'image');
  const [s, , b, h, title] = token.type.scale.map((n) => Math.round(n * scale));
  // 页眉/页脚跟着安全区走：默认 cardPadding=90 时恰好是 44 / 40（老基线逐字节不变），
  // 换窄画幅时自动收进，避免页眉压在正文上。
  const chromeTop = Math.round(token.space.cardPadding / 2) - 1;
  const footerBottom = chromeTop - 4;
  // 配方覆盖：默认(editorial/normal)为空串，保证与 v0.4 字节一致
  const recipe = token.recipe || defaultRecipe();
  const override = isDefaultRecipe(token.recipe) ? '' : ornamentOverride(recipe, token);
  // 纸张/字体：缺省均为空串，默认输出保持字节一致
  const paperBlock = paperCSS(token.paper, token);
  const fontFace = token.fontFace ? `\n    ${token.fontFace}` : '';
  const sansStack = token.type.sansFamily ? fontStack(token.type.sansFamily, 'sans') : '"Noto Sans CJK SC",sans-serif';
  const serifStack = token.type.family === 'Noto Serif CJK SC' ? '"Noto Serif CJK SC","Noto Serif CJK SC",serif' : fontStack(token.type.family, 'serif');
  const monoStack = `"${token.type.monoFamily}",monospace`;
  const dirCSS = directiveCSS(slots, token, scale, sansStack);
  // 新增的 Markdown 元素（表格/链接/删除线/嵌套列表/行内图/任务框）样式**按需注入**：
  // 没有这些元素的文档，一个字节都不能变（默认路径字节不变的第五次守线）
  const dense = slots.map((x) => (x.block.table ? JSON.stringify(x.block.table) : x.block.text || '') + (x.block.items || []).join('')).join('');
  const hasTable = slots.some((x) => x.variant === 'table');
  const hasLink = dense.includes('<a ');
  const hasDel = dense.includes('<del>');
  const hasNested = slots.some((x) => (x.block.listTree || []).some((it) => it.depth > 0 || it.checked !== undefined));
  const hasInlineImg = dense.includes('inline-img');
  const mdBits: string[] = [];
  const px = (n: number) => Math.round(n * scale);
  if (hasTable) {
    const m = tableMetrics(token);
    mdBits.push(`
    .table-slot table { width:100%; border-collapse:collapse; font-size:${px(m.size)}px; line-height:${m.lh};
      table-layout:fixed; word-break:break-word; }
    .table-slot th { font-family:${sansStack}; font-size:${px(m.headSize)}px; font-weight:700; color:${token.color.fg};
      text-align:left; letter-spacing:1px; padding:${px(m.padY)}px ${px(m.padX)}px;
      border-bottom:2px solid ${token.color.accent}; }
    .table-slot td { padding:${px(m.padY)}px ${px(m.padX)}px; vertical-align:top;
      border-bottom:1px solid ${token.color.border}; }
    .table-slot tbody tr:last-child td { border-bottom:none; }`);
  }
  if (hasLink) mdBits.push(`
    .content a { color:${token.color.accent}; text-decoration:none;
      border-bottom:1px solid ${token.color.accent}; padding-bottom:1px; }`);
  if (hasDel) mdBits.push(`
    .content del { color:${token.color.muted}; text-decoration:line-through; }`);
  if (hasNested) mdBits.push(`
    .num-list .num-list, .bul-list .bul-list, .num-list .bul-list, .bul-list .num-list { margin-top:${Math.round(10 * scale)}px; }
    .num-list li .num-list, .num-list li .bul-list,
    .bul-list li .num-list, .bul-list li .bul-list { padding-left:${Math.round(40 * scale)}px; }
    /* 子级字号收一档：只靠缩进区分层级在卡片上太弱 */
    .num-list li .num-list li, .bul-list li .bul-list li,
    .num-list li .bul-list li, .bul-list li .num-list li { font-size:${Math.round(b * 0.94)}px; }
    .task { display:inline-block; width:1.4em; color:${token.color.accent}; font-family:${sansStack}; }`);
  // 多段引用：段间要有呼吸，否则两段挤成一块
  if (slots.some((x) => x.variant === 'pull-quote' && x.block.text.includes('\n'))) mdBits.push(`
    .content blockquote p + p { margin-top:${Math.round(b * 0.9)}px; }`);
  if (hasInlineImg) mdBits.push(`
    .inline-img { display:inline-block; vertical-align:-0.18em; max-height:1.5em; max-width:6em;
      border-radius:${Math.max(2, token.radius - 4)}px; }
    p:has(.inline-img), li:has(.inline-img) { line-height:${token.type.lineHeight}; }`);
  const mdCSS = mdBits.join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>${fontFace}
    * { margin:0; padding:0; box-sizing:border-box; }
    html,body { width:${token.canvas.width}px; background:${token.color.bg}; }
    body {
      font-family:${serifStack};
      color:${token.color.fg};
      padding:${token.space.cardPadding}px;
      position:relative;
    }
    .chrome { position:absolute; top:${chromeTop}px; left:${token.space.cardPadding}px; right:${token.space.cardPadding}px;
      display:flex; justify-content:space-between; font-size:${s}px; color:${token.color.muted};
      letter-spacing:2px; font-family:${sansStack}; }
    .content { min-height:${token.canvas.height - token.space.cardPadding * 2 - 90}px; }
    .slot { margin-bottom:${Math.round(token.space.unit * 3.5 * scale)}px; }
    h1 { font-size:${title}px; font-weight:700; line-height:1.35; letter-spacing:1px; }
    .kicker { font-family:${sansStack}; font-size:${b}px; color:${token.color.accent};
      font-weight:700; margin-bottom:28px; letter-spacing:3px; }
    .cover-rule { width:120px; height:6px; background:${token.color.accent}; margin-top:48px; }
    h2 { font-size:${h}px; font-weight:700; line-height:1.4; padding-left:24px;
      border-left:8px solid ${token.color.accent}; }
    p { font-size:${b}px; line-height:${token.type.lineHeight}; color:${token.color.fg}; }
    strong { color:${token.color.accent}; font-weight:700; }
    code.inline { font-family:"${token.type.monoFamily}",monospace; font-size:${b - 3}px;
      background:${token.color.surface}; padding:2px 8px; border-radius:${token.radius}px; }
    .num-list,.bul-list { list-style:none; counter-reset:n; }
    .num-list li, .bul-list li { font-size:${b}px; line-height:${token.type.lineHeight};
      margin-bottom:${Math.round(18 * scale)}px; padding-left:64px; position:relative; }
    .num-list li { counter-increment:n; }
    .num-list li::before { content:counter(n,decimal-leading-zero); position:absolute; left:0; top:2px;
      color:${token.color.accent}; font-weight:700; font-family:${sansStack}; font-size:${b}px; }
    .bul-list li::before { content:"—"; position:absolute; left:4px; color:${token.color.accent}; font-weight:700; }
    blockquote { font-size:${b + 2}px; line-height:${token.type.lineHeight}; color:${token.color.fg};
      border-left:8px solid ${token.color.accent}; padding:16px 0 16px 36px; font-style:italic; }
    pre { background:${token.color.fg}; color:${token.color.bg}; padding:${Math.round(36 * scale)}px;
      border-radius:${token.radius}px; font-size:${s}px; line-height:1.6; overflow:hidden;
      font-family:"${token.type.monoFamily}",monospace; white-space:pre-wrap; word-break:break-word; overflow-wrap:anywhere; }
    .callout { background:${token.color.surface}; border:1px solid ${token.color.border};
      border-top:6px solid ${token.color.accent}; padding:${Math.round(32 * scale)}px;
      font-size:${b}px; line-height:${token.type.lineHeight}; border-radius:${token.radius}px; }
    .divider { border:none; border-top:2px solid ${token.color.border}; margin:24px 0; }
    .chart-slot svg { display:block; width:100%; height:auto; }${hasImage ? `
    .img-slot figure { margin:0; }
    .img-slot img { display:block; max-width:100%; height:auto; border-radius:${token.radius}px;
      background:${token.color.surface}; object-fit:contain; }
    .img-slot figcaption { margin-top:${Math.round(16 * scale)}px; font-size:${s}px; line-height:1.6;
      color:${token.color.muted}; letter-spacing:.3px; border-left:3px solid ${token.color.accent}; padding-left:12px; }` : ''}${dirCSS}${mdCSS}
    .footer { position:absolute; bottom:${footerBottom}px; left:${token.space.cardPadding}px; right:${token.space.cardPadding}px;
      display:flex; justify-content:space-between; font-size:${s}px; color:${token.color.muted};
      border-top:1px solid ${token.color.border}; padding-top:16px; font-family:${sansStack}; }${override}${paperBlock}
  </style></head><body>
    <div class="chrome"><span>${esc(token.chrome.brand)}</span><span>${pageNo} / ${total}</span></div>
    <div class="content">${body}</div>
    <div class="footer"><span>${esc(token.chrome.footer)}</span><span>TF·${String(pageNo).padStart(2, '0')}</span></div>
  </body></html>`;
}

// 防溢出重试：测量真实内容高度，超限则按比例降级重排
async function renderPageWithRetry(page: Page, slots: LayoutSlot[], token: DesignToken, pageNo: number, total: number): Promise<void> {
  const max = 6;
  let scale = 1;
  for (let attempt = 0; attempt < max; attempt++) {
    await page.setContent(buildHTML(slots, token, pageNo, total, scale), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const dims = await page.evaluate(() => {
      const c = document.querySelector('.content') as HTMLElement;
      // 不能用 scrollHeight：.content 有 min-height，内容再少 scrollHeight 也等于 clientHeight，
      // 这个判断会永远通过 —— 等于防溢出从来没生效过。用「最后一个块的底边」量真实内容高。
      const slots = Array.from(c.querySelectorAll(':scope > .slot')) as HTMLElement[];
      const top = c.getBoundingClientRect().top;
      const last = slots[slots.length - 1];
      const used = last ? Math.ceil(last.getBoundingClientRect().bottom - top) : 0;
      return { h: used, avail: c.clientHeight };
    });
    if (dims.h <= dims.avail + 4) return; // 通过
    scale = Math.max(0.62, scale * 0.94);  // 降级：整体缩小字号
  }
  // 到达这里说明内容过密，仍输出（分页阶段应尽量规避）
  console.warn(`  ⚠ 第 ${pageNo} 页在 ${max} 次降级后仍偏密，建议拆分内容`);
}

// 自动发现可用的 Chromium：环境变量 → Playwright 自带 → 缓存目录扫描（跨平台）
function findChromium(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }
  // Playwright 期望的默认路径（标准 playwright install 后必然命中）
  try {
    const expected = chromium.executablePath();
    if (fs.existsSync(expected)) return expected;
  } catch { /* ignore */ }
  // 扫描缓存里已安装的其他版本（应对版本错配）
  const home = process.env.HOME || '/root';
  const cache = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Caches', 'ms-playwright')
    : path.join(home, '.cache', 'ms-playwright');
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache).sort().reverse();
    // 每个平台的候选相对路径（headless shell 优先）
    const rels = process.platform === 'darwin'
      ? [
          'chrome-headless-shell-mac-arm64/chrome-headless-shell',
          'chrome-headless-shell-mac-x64/chrome-headless-shell',
          'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        ]
      : [
          'chrome-headless-shell-linux64/chrome-headless-shell',
          'chrome-linux/chrome',
          'chrome-linux64/chrome',
        ];
    for (const d of dirs) {
      if (!d.startsWith('chromium')) continue;
      for (const r of rels) {
        const c = path.join(cache, d, ...r.split('/'));
        if (fs.existsSync(c)) return c;
      }
    }
  }
  return undefined;
}

export async function launchBrowser() {
  const execPath = findChromium();
  return chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
  });
}

/**
 * PDF 页面尺寸：默认 3:4（1080×1440）沿用 A4，保证老产物逐字节不变；
 * 显式改过画幅时按画幅出页 —— 否则「选了 16:9 却打出一张 A4」等于参数没生效。
 */
export function pdfPageSize(token: DesignToken): { format: 'A4' } | { width: string; height: string } {
  const isDefaultCanvas = token.canvas.width === 1080 && token.canvas.height === 1440;
  return isDefaultCanvas
    ? { format: 'A4' as const }
    : { width: `${token.canvas.width}px`, height: `${token.canvas.height}px` };
}

// PDF 适配：把每一页排版渲染进一个 PDF 文件（矢量文字，可搜索可复制）
export async function renderPDF(
  plan: { pages: LayoutSlot[][] },
  token: DesignToken,
  outFile: string
): Promise<{ file: string }> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: token.canvas.width, height: token.canvas.height } });
    const total = plan.pages.length;
    const html = plan.pages
      .map((slots, i) => buildHTML(slots, token, i + 1, total, 1))
      .join('<div style="page-break-after:always"></div>');
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.pdf({ path: outFile, ...pdfPageSize(token), printBackground: true, preferCSSPageSize: false });
    // 归一化 PDF 元数据日期：Chromium 会嵌入当前时间，破坏确定性。
    // 替换的字符串长度完全一致，不改变 xref 字节偏移。
    const buf = fs.readFileSync(outFile);
    const normalized = buf.toString('latin1').replace(/D:\d{14}/g, "D:20000101000000");
    fs.writeFileSync(outFile, Buffer.from(normalized, 'latin1'));
    console.log(`  ✓ ${path.basename(outFile)} (PDF)`);
    return { file: outFile };
  } finally {
    await browser.close();
  }
}

export async function renderPages(
  plan: { pages: LayoutSlot[][] },
  token: DesignToken,
  outDir: string,
  prefix = 'card'
): Promise<{ file: string; width: number; height: number }[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();
  const outputs: { file: string; width: number; height: number }[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: token.canvas.width, height: token.canvas.height },
      deviceScaleFactor: 1,
    });
    const total = plan.pages.length;
    for (let i = 0; i < total; i++) {
      await renderPageWithRetry(page, plan.pages[i], token, i + 1, total);
      const file = path.join(outDir, `${prefix}-${String(i + 1).padStart(2, '0')}.png`);
      await page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
      outputs.push({ file, width: token.canvas.width, height: token.canvas.height });
      console.log(`  ✓ ${path.basename(file)}`);
    }
  } finally {
    await browser.close();
  }
  return outputs;
}
