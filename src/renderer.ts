// ⑤ 渲染层：HTML 生成 + Playwright 截图 + 防溢出重试
// 核心保证：同输入同输出、零乱码、零溢出。
//
// playwright 只在类型层静态引用；运行时走 bootstrap 的动态 import。
// 原因：它在 optionalDependencies，受限网络下可能装不上，静态 import 会让整个模块加载期就崩。
import type { Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { LayoutSlot, DesignToken, LayoutRecipe, ListItem } from './types';
import { chartToSVG, chartHeight } from './chart/render';
import { defaultRecipe, densityMultiplier } from './design/recipe';
import { imageBox, splitStat, statMetrics, quoteMetrics, stepsMetrics, tableMetrics, tableColRatios, defMetrics, decideVariant, footerMetrics, contentUsableHeight } from './layout';
import { paperCSS } from './design/paper';
import { fontStack } from './design/fonts';
import { FONT_URL_GLOB, faceFileFromUrl } from './design/subsets';
import { ensureBrowser, loadPlaywright, BrowserUnavailableError, findSystemBrowser } from './bootstrap';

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
  // 引用容器：内部逐块渲染（v1.2 §23）。嵌套层级靠 data-depth 递减左边条宽度
  if (variant === 'quote-nest' && block.children && token) {
    const inner = block.children
      .map((c) => renderSlot({ block: c, variant: decideVariant(c), estimated: 0 }, token, scale))
      .join('');
    return `<div class="slot quote-nest"><blockquote>${inner}</blockquote></div>`;
  }
  // 表格块：结构决定版式（和图片/图表一样，没语义标注也绝不能退化成段落）
  if (variant === 'table' && block.table && token) {
    const t = block.table;
    // 列宽权重（v1.3 批次 B）：窄列窄、宽列宽。百分比与估算层同源，
    // 因为两边都从 tableColRatios() 出发 —— 估算乘内容宽得像素，这里直接写百分比。
    const m = tableMetrics(token);
    const ratios = tableColRatios(t.head, t.rows, m.size);
    const colgroup = ratios.length > 1
      ? `<colgroup>${ratios.map((r) => `<col style="width:${(r * 100).toFixed(3)}%">`).join('')}</colgroup>`
      : '';
    const th = t.head
      .map((c, k) => `<th style="text-align:${t.align[k] || 'left'}">${c}</th>`)
      .join('');
    const rows = t.rows
      .map((r) => `<tr>${r.map((c, k) => `<td style="text-align:${t.align[k] || 'left'}">${c}</td>`).join('')}</tr>`)
      .join('');
    return `<div class="slot table-slot"><table>${colgroup}<thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  // 定义式列表（§24 批次 C）：排版上是"小标题 + 缩进正文"，不是一段话
  if (variant === 'deflist' && block.defList && token) {
    // 同一术语的多条定义只出一个 <dt>：`<dt>甲</dt><dd>1</dd><dd>2</dd>` 是合法的 dl，
    // 而"甲 / 甲 / 甲"连着出现三次，读者会以为写错了
    let items = '';
    let lastTerm: string | null = null;
    for (const it of block.defList) {
      if (it.term !== lastTerm) { items += `<dt>${it.term}</dt>`; lastTerm = it.term; }
      items += `<dd>${it.def}</dd>`;
    }
    return `<div class="slot deflist"><dl>${items}</dl></div>`;
  }
  // 文末注：编号与正文里的上标一致（标签本身就是编号）
  if (variant === 'footnotes' && block.footnotes) {
    const items = block.footnotes
      .map((n) => `<li><span class="fn-id">${esc(n.id)}</span>${n.text}</li>`)
      .join('');
    return `<div class="slot footnotes"><div class="fn-title">注</div><ol>${items}</ol></div>`;
  }
  const mark = token ? (token.recipe || defaultRecipe()).ornament.coverMark : 'solid-bar';
  // 封面 kicker：默认（undefined / 主题未设）仍是 'FEATURE / 专题'，老基线逐字节不变；
  // 显式 '' = 移除整块；非空 = 自定义文案。三态语义与 chrome.brand/footer 一致。
  const kicker = token?.chrome?.coverKicker;
  const kickerHTML = kicker === ''
    ? ''
    : `<div class="kicker">${esc(kicker === undefined ? 'FEATURE / 专题' : kicker)}</div>`;
  switch (variant) {
    case 'cover':
      return `<div class="slot cover">${kickerHTML}<h1>${safeHtml(block.text)}</h1>${coverMark(mark)}</div>`;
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
    // 分页符在 buildPlan 里就被消费掉了，正常不会走到这里。
    // 留一个空分支是为了万一有消费方直接遍历 blocks（而不是 pages）时不吐出一个带间距的空壳。
    case 'page-break':
      return '';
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
  // 引用内子块也算「这页出现的元素」：不然引用里的表格拿不到 .table-slot 的样式，
  // 会掉成一张没边框没表头线的裸表（这正是"静默降级"的典型长相）
  const flat: LayoutSlot[] = [];
  const flatten = (list: LayoutSlot[]) => {
    for (const s of list) {
      flat.push(s);
      if (s.block.children?.length) {
        flatten(s.block.children.map((c) => ({ block: c, variant: decideVariant(c), estimated: 0 })));
      }
    }
  };
  flatten(slots);
  const hasImage = flat.some((x) => x.variant === 'image');
  const [s, , b, h, title] = token.type.scale.map((n) => Math.round(n * scale));
  // 页眉/页脚跟着安全区走：默认 cardPadding=90 时恰好是 44 / 40（老基线逐字节不变），
  // 换窄画幅时自动收进，避免页眉压在正文上。
  const { chromeTop, footerBottom } = footerMetrics(token);
  // 配方覆盖：默认(editorial/normal)为空串，保证与 v0.4 字节一致
  const recipe = token.recipe || defaultRecipe();
  const override = isDefaultRecipe(token.recipe) ? '' : ornamentOverride(recipe, token);
  // 纸张/字体：缺省均为空串，默认输出保持字节一致
  const paperBlock = paperCSS(token.paper, token);
  const fontFace = token.fontFace ? `\n    ${token.fontFace}` : '';
  const sansStack = token.type.sansFamily ? fontStack(token.type.sansFamily, 'sans') : '"Noto Sans CJK SC",sans-serif';
  const serifStack = token.type.family === 'Noto Serif CJK SC' ? '"Noto Serif CJK SC","Noto Serif CJK SC",serif' : fontStack(token.type.family, 'serif');
  // 等宽：内置子集排在最前，字形来源才与机器无关（系统里有没有同名族都不影响）。
  // 用户显式 --mono 时让位给他的选择，我们的字面退到第二顺位当兜底。
  // 注意不能把 "Noto Sans Mono CJK SC" 留在栈里：本机没有这个族时 fontconfig 会把它
  // 替换成别的 CJK 字体，落到系统字形上——屏蔽系统 CJK 后同一份文档的字形就变了。
  // 拉丁走内置等宽、中文走内置黑体，两级都是自带的，才叫自包含。
  const monoStack = token.type.monoFamily === 'Noto Sans Mono CJK SC'
    ? '"TypoForge Mono","Noto Sans CJK SC",monospace'
    : `"${token.type.monoFamily}","TypoForge Mono","Noto Sans CJK SC",monospace`;
  const dirCSS = directiveCSS(flat, token, scale, sansStack);
  // 新增的 Markdown 元素（表格/链接/删除线/嵌套列表/行内图/任务框）样式**按需注入**：
  // 没有这些元素的文档，一个字节都不能变（默认路径字节不变的第五次守线）
  const dense = flat.map((x) => (x.block.table ? JSON.stringify(x.block.table) : x.block.text || '') + (x.block.items || []).join('')).join('');
  const hasTable = flat.some((x) => x.variant === 'table');
  const hasLink = dense.includes('<a ');
  const hasDel = dense.includes('<del>');
  const hasNested = flat.some((x) => (x.block.listTree || []).some((it) => it.depth > 0 || it.checked !== undefined));
  const hasInlineImg = dense.includes('inline-img');
  const hasMark = dense.includes('<mark');
  const hasSupSub = dense.includes('<sup>') || dense.includes('<sub>');
  const mdBits: string[] = [];
  const px = (n: number) => Math.round(n * scale);
  if (hasTable) {
    const m = tableMetrics(token);
    mdBits.push(`
    .table-slot table { width:100%; border-collapse:collapse; font-size:${px(m.size)}px; line-height:${m.lh};
      table-layout:fixed; overflow-wrap:anywhere; }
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
  // 高亮（v1.3 批次 B）：默认 <mark> 是黄底黑字，在卡片上像被荧光笔乱涂了一下，
  // 所以必须覆盖成「强调色的半高底色」—— 只染下半截，读起来是划线而不是色块。
  // 定义列表 / 文末注 / 脚注上标：只在真出现时注入
  if (flat.some((x) => x.variant === 'deflist')) {
    const m = defMetrics(token);
    mdBits.push(`
    .deflist dl { margin:0; }
    .deflist dt { font-size:${px(m.termSize)}px; font-weight:700; line-height:1.5; color:${token.color.fg}; }
    .deflist dt { margin-top:${px(m.itemGap)}px; }
    .deflist dt:first-child { margin-top:0; }
    .deflist dd { margin:${px(m.gap)}px 0 0 ${px(m.indent)}px;
      font-size:${px(m.defSize)}px; line-height:${m.lh}; color:${token.color.fg}; }`);
  }
  if (flat.some((x) => x.variant === 'footnotes')) {
    const m = defMetrics(token);
    mdBits.push(`
    .footnotes { border-top:1px solid ${token.color.border}; padding-top:${Math.round(14 * scale)}px; }
    .footnotes .fn-title { font-family:${sansStack}; font-size:${px(m.noteTitleH)}px; letter-spacing:3px;
      color:${token.color.muted}; margin-bottom:${Math.round(10 * scale)}px; }
    .footnotes ol { list-style:none; counter-reset:fn; }
    .footnotes li { font-size:${px(m.noteSize)}px; line-height:1.6; color:${token.color.muted};
      padding-left:${px(m.indent)}px; position:relative; margin-bottom:${px(m.noteGap)}px; }
    .footnotes li:last-child { margin-bottom:0; }
    .footnotes .fn-id { position:absolute; left:0; color:${token.color.accent}; font-weight:700; }`);
  }
  if (dense.includes('<sup class="fn">')) mdBits.push(`
    .content sup.fn { font-size:.66em; color:${token.color.accent}; font-weight:700;
      top:-.5em; margin-left:.1em; }`);
  if (hasMark) mdBits.push(`
    .content mark.hl { background:linear-gradient(180deg,transparent 52%,${token.color.accent}38 52%);
      color:inherit; padding:0 .08em; }`);
  // 上下标：字号缩一档、行高归零，否则会把整行字距顶开
  if (hasSupSub) mdBits.push(`
    .content sup, .content sub { font-size:.72em; line-height:0; position:relative; vertical-align:baseline; }
    .content sup { top:-.46em; }
    .content sub { bottom:-.22em; }`);
  if (hasNested) mdBits.push(`
    .num-list .num-list, .bul-list .bul-list, .num-list .bul-list, .bul-list .num-list { margin-top:${Math.round(10 * scale)}px; }
    .num-list li .num-list, .num-list li .bul-list,
    .bul-list li .num-list, .bul-list li .bul-list { padding-left:${Math.round(40 * scale)}px; }
    /* 子级字号收一档：只靠缩进区分层级在卡片上太弱 */
    .num-list li .num-list li, .bul-list li .bul-list li,
    .num-list li .bul-list li, .bul-list li .num-list li { font-size:${Math.round(b * 0.94)}px; }
    .task { display:inline-block; width:1.4em; color:${token.color.accent}; font-family:${sansStack}; }`);
  // 多段引用：段间要有呼吸，否则两段挤成一块
  if (flat.some((x) => x.variant === 'pull-quote' && x.block.text.includes('\n'))) mdBits.push(`
    .content blockquote p + p { margin-top:${Math.round(b * 0.9)}px; }`);
  if (hasInlineImg) mdBits.push(`
    .inline-img { display:inline-block; vertical-align:-0.18em; max-height:1.5em; max-width:6em;
      border-radius:${Math.max(2, token.radius - 4)}px; }
    p:has(.inline-img), li:has(.inline-img) { line-height:${token.type.lineHeight}; }`);
  // 引用容器：只在真出现时注入，默认路径一个字节不多
  if (flat.some((x) => x.variant === 'quote-nest')) {
    mdBits.push(`
    .quote-nest blockquote { border-left:${Math.round(8 * scale)}px solid ${token.color.accent};
      padding:${Math.round(16 * scale)}px 0 ${Math.round(16 * scale)}px ${Math.round(36 * scale)}px;
      font-style:normal; }
    .quote-nest blockquote > .slot { margin-bottom:${Math.round(token.space.unit * 3.5 * scale)}px; }
    /* 嵌套层级：左边条变细、字号收一档、去掉上下内边距 —— 只靠缩进分不出内外层 */
    .quote-nest blockquote blockquote { border-left-width:${Math.round(5 * scale)}px;
      padding:0 0 0 ${Math.round(28 * scale)}px; font-size:0.94em; }
    .quote-nest blockquote blockquote blockquote { border-left-width:${Math.round(3 * scale)}px;
      padding-left:${Math.round(22 * scale)}px; font-size:0.9em; }`);
  }
  const mdCSS = mdBits.join('');
  // 页眉/页脚左右四段各自独立三态。默认（各段 undefined / 非空）输出与旧版逐字节一致。
  // 左段 '' = 空 span 占位以维持 flex 两端对齐；右段 '' = 整段不渲染（连 span 都不留）。
  const brandHTML = token.chrome.brand === '' ? '<span></span>' : `<span>${esc(token.chrome.brand)}</span>`;
  const footerHTML = token.chrome.footer === '' ? '<span></span>' : `<span>${esc(token.chrome.footer)}</span>`;
  // 页码右段：undefined → 默认 `n / total`；'' → 移除；非空 → 模板（{n}/{total} 占位）。
  const pageNoRaw = token.chrome.pageNumber;
  const pageNumberHTML = pageNoRaw === ''
    ? ''
    : `<span>${esc(pageNoRaw === undefined ? `${pageNo} / ${total}` : pageNoRaw.replaceAll('{n}', String(pageNo)).replaceAll('{total}', String(total)))}</span>`;
  // 页脚编号右段：undefined → 默认 `TF·nn`（两位补零）；'' → 移除；非空 → 模板（{n} 占位）。
  const pageCodeRaw = token.chrome.pageCode;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pageCodeHTML = pageCodeRaw === ''
    ? ''
    : `<span>${esc(pageCodeRaw === undefined ? `TF·${pad2(pageNo)}` : pageCodeRaw.replaceAll('{n}', String(pageNo)))}</span>`;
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
    .content { min-height:${contentUsableHeight(token)}px; }
    .slot { margin-bottom:${Math.round(token.space.unit * 3.5 * scale)}px; }
    h1 { font-size:${title}px; font-weight:700; line-height:1.35; letter-spacing:1px; }
    .kicker { font-family:${sansStack}; font-size:${b}px; color:${token.color.accent};
      font-weight:700; margin-bottom:28px; letter-spacing:3px; }
    .cover-rule { width:120px; height:6px; background:${token.color.accent}; margin-top:48px; }
    h2 { font-size:${h}px; font-weight:700; line-height:1.4; padding-left:24px;
      border-left:8px solid ${token.color.accent}; }
    p { font-size:${b}px; line-height:${token.type.lineHeight}; color:${token.color.fg}; }
    strong { color:${token.color.accent}; font-weight:700; }
    code.inline { font-family:${monoStack}; font-size:${b - 3}px;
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
      font-family:${monoStack}; white-space:pre-wrap; word-break:break-word; overflow-wrap:anywhere; }
    /* UA 样式表给 code 单独写了 font-family:monospace，会盖掉 pre 上的字体栈，
       于是代码块里的中文换成系统字体 —— 屏蔽 CJK 后直接变豆腐块。必须显式继承。 */
    pre code { font-family:inherit; }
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
    <div class="chrome">${brandHTML}${pageNumberHTML}</div>
    <div class="content">${body}</div>
    <div class="footer">${footerHTML}${pageCodeHTML}</div>
  </body></html>`;
}

// 防溢出重试：测量真实内容高度，超限则按比例降级重排
async function renderPageWithRetry(page: Page, slots: LayoutSlot[], token: DesignToken, pageNo: number, total: number): Promise<FontStatus> {
  const max = 6;
  let scale = 1;
  let status: FontStatus = { loaded: [], failed: [], declared: 0 };
  for (let attempt = 0; attempt < max; attempt++) {
    await page.setContent(buildHTML(slots, token, pageNo, total, scale), { waitUntil: 'load' });
    // 字形必须在这一步就位，否则测量的行宽和截图的字形来自两套字体
    status = await settleFonts(page);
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
    if (dims.h <= dims.avail + 4) return status; // 通过
    scale = Math.max(0.62, scale * 0.94);  // 降级：整体缩小字号
  }
  // 到达这里说明内容过密，仍输出（分页阶段应尽量规避）
  console.warn(`  ⚠ 第 ${pageNo} 页在 ${max} 次降级后仍偏密，建议拆分内容`);
  return status;
}

/** 降级到系统浏览器后记住它：一页一次 launch 的话，每页都会先撞一次同一堵墙 */
let systemFallback: string | undefined;

/**
 * 启动浏览器。缺引擎时由 bootstrap 负责「检测 → 引导 → 下载 → 重试」，
 * 这里只做一件事：拿到一个可用的 browser。
 *
 * 注意：这个函数是**整个程序里唯一会触发自动下载**的地方，且只在真正要出图时被调用。
 * `typoforge studio` 启动不会走到这里 —— 用户只是想看界面时，不该被迫等三分钟（施工图坑 21-b）。
 *
 * 第二层兜底：playwright 自带的 chromium 二进制有「最低系统版本」，在 macOS 10.15
 * 这类老系统上**装了也加载不了**（Chromium 141 要 macOS 14+）。此时不是报错退出，
 * 而是换用用户机器上已装的 Chrome / Edge —— 老系统上它往往是唯一能跑的那个。
 */
export async function launchBrowser() {
  const status = await ensureBrowser();
  if (!status.ok) throw new BrowserUnavailableError(status);

  const pw = await loadPlaywright();
  if (!pw) throw new BrowserUnavailableError({ ok: false, reason: 'no-module', message: 'playwright 不可用' });

  const target = systemFallback || status.executablePath;
  const launch = (exe?: string) => pw.chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });

  try {
    return await launch(target);
  } catch (e) {
    const sys = findSystemBrowser();
    if (!sys || sys.path === target) throw e;
    console.warn(`[typoforge] ⚠ 自带 Chromium 起不来，改用系统 ${sys.name}：${sys.path}`);
    console.warn('[typoforge] ⚠ 老系统兼容通道：渲染结果可能与标准包有像素级差异');
    systemFallback = sys.path;
    return launch(sys.path);
  }
}

/**
 * 注册字体路由：把 https://typoforge.local/fonts/x.woff2 的请求换成磁盘上的子集字节。
 *
 * 为什么不用 file:// 或相对路径：setContent 的页面在 about:blank，两者都被安全策略拦掉（§22.7）。
 * route 走网络栈拦截，不受同源限制 —— 但**必须按 page 注册**（坑 22-f）：
 * 少注册一个 page，那一页就静默掉字体，字形变了却不报错，是最难查的一类 bug。
 */
async function installFontRoutes(page: Page): Promise<void> {
  // 字节读一次留在内存：一页一次 setContent 会把 @font-face 重新请求一遍，
  // 22 页就是 22×8.8MB 的盘上读，没必要
  const cache = new Map<string, Buffer>();
  await page.route(FONT_URL_GLOB, async (route) => {
    const file = faceFileFromUrl(route.request().url());
    if (!file) {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'font not found' });
      return;
    }
    let buf = cache.get(file);
    if (!buf) { buf = fs.readFileSync(file); cache.set(file, buf); }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      body: buf,
    });
  });
}

/**
 * 把声明的每一个字面都**显式加载**一遍，再等 fonts.ready。
 *
 * 为什么必须显式：@font-face 是懒加载的 —— 只有某个字真正用到该字面时才会去拉。
 * 于是「代码块里的中文」这种**二级回落**（mono 缺字 → 回落到 sans）会在排版中途才发起请求，
 * fonts.ready 早已 resolve，截图却可能落在字形到位之前：同一份输入两次出图不一样。
 * 实测就是这里漏的（第 6 页代码块里的中文变豆腐块）。
 */
async function settleFonts(page: Page): Promise<FontStatus> {
  await page.evaluate(async () => {
    const sample = 'AaBb0123 中文测试，。「」';
    const jobs: Promise<unknown>[] = [];
    for (const f of Array.from(document.fonts)) {
      const fam = f.family.replace(/"/g, '');
      jobs.push(document.fonts.load(`${f.weight} 16px "${fam}"`, sample).catch(() => null));
    }
    await Promise.all(jobs);
    await document.fonts.ready;
  });
  return probeFonts(page);
}

/**
 * 字形加载体检：@font-face 写了不等于加载成功（URL 404、格式不认、route 漏注册都长一个样）。
 * 只在真正出图时跑一次，失败必须发声 —— 静默掉字体等于静默破坏跨机一致性。
 */
export interface FontStatus { loaded: string[]; failed: string[]; declared: number }

export async function probeFonts(page: Page): Promise<FontStatus> {
  return page.evaluate(() => {
    const all = Array.from(document.fonts);
    const tag = (f: FontFace) => `${f.family.replace(/"/g, '')}@${f.weight}`;
    return {
      declared: all.length,
      loaded: all.filter((f) => f.status === 'loaded').map(tag),
      failed: all.filter((f) => f.status === 'error').map(tag),
    };
  });
}

/** 一页渲染完之后核对字形，只警告一次（22 页的文档不该刷 22 条同样的警告） */
let fontWarned = false;
function checkFontStatus(status: FontStatus): void {
  if (fontWarned) return;
  if (status.declared === 0) return;
  if (status.failed.length) {
    fontWarned = true;
    console.warn(
      `  ⚠ 字体加载失败：${status.failed.join(', ')}\n` +
      `    已回退到系统字体 —— 这台机器出的图与别人的不同，跨机哈希会不一致\n` +
      `    排查：pnpm fonts:build 重建子集，或 typoforge doctor 看第五项`
    );
  } else if (!status.loaded.length) {
    fontWarned = true;
    console.warn('  ⚠ @font-face 已声明但一个字面都没加载上，正在用系统字体');
  }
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
    await installFontRoutes(page);
    const total = plan.pages.length;
    const html = plan.pages
      .map((slots, i) => buildHTML(slots, token, i + 1, total, 1))
      .join('<div style="page-break-after:always"></div>');
    await page.setContent(html, { waitUntil: 'load' });
    checkFontStatus(await settleFonts(page));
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
    await installFontRoutes(page);
    const total = plan.pages.length;
    for (let i = 0; i < total; i++) {
      const status = await renderPageWithRetry(page, plan.pages[i], token, i + 1, total);
      if (i === 0) checkFontStatus(status);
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
