// ⑥ 分发层：平台适配（真实产出，非占位）
import * as fs from 'fs';
import * as path from 'path';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest } from './types';
import { renderSlot, renderPages, renderPDF } from './renderer';
import { chartToSVG, chartHeight } from './chart/render';

export type Platform = 'xhs' | 'wechat' | 'x' | 'pdf';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function supportedPlatforms(): string[] {
  return ['xhs', 'wechat', 'x', 'pdf'];
}

// ---------- 公众号：全内联样式 HTML，粘贴不丢格式 ----------

export function adaptWechat(ir: ContentIR, plan: LayoutPlan, token: DesignToken): { html: string; text: string } {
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
  };

  const parts: string[] = [];
  for (const slot of plan.pages.flat()) {
    const { variant, block } = slot;
    const safe = block.text
      .replace(/&lt;strong&gt;(.+?)&lt;\/strong&gt;/g, `<strong style="${style.strong}">$1</strong>`)
      .replace(/&lt;code&gt;(.+?)&lt;\/code&gt;/g, `<code style="${style.code}">$1</code>`)
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    switch (variant) {
      case 'cover':
        parts.push(`<section><h1 style="${style.h1}">${safe}</h1><hr style="border:none;border-top:6px solid ${token.color.accent};width:120px;margin:0 0 40px;"></section>`);
        break;
      case 'section':
        parts.push(`<h2 style="${style.h2}">${safe}</h2>`);
        break;
      case 'numbered-list':
        parts.push(`<ol style="padding-left:24px;">${(block.items || []).map((it) => `<li style="${style.li}">${it}</li>`).join('')}</ol>`);
        break;
      case 'bullet-list':
        parts.push(`<ul style="padding-left:24px;">${(block.items || []).map((it) => `<li style="${style.li}">${it}</li>`).join('')}</ul>`);
        break;
      case 'pull-quote':
        parts.push(`<blockquote style="${style.quote}">${safe}</blockquote>`);
        break;
      case 'code-block':
        parts.push(`<pre style="${style.pre}"><code>${block.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`);
        break;
      case 'divider':
        parts.push(`<hr style="${style.hr}">`);
        break;
      case 'chart-bar': case 'chart-line': case 'chart-timeline': case 'chart-pie': case 'chart-stacked-bar': {
        if (block.chart) {
          const w = token.canvas.width - 120;
          const h = chartHeight(block.chart, token);
          const svg = chartToSVG(block.chart, token, w, h);
          // 公众号内联 SVG；外容器固定宽度保证缩放
          parts.push(`<section style="margin:0 0 28px;overflow:hidden;">${svg}<p style="font-size:${b - 4}px;color:${token.color.muted};text-align:center;margin:8px 0 0;">图：${esc(block.chart.options.title || block.chart.series.map((s) => s.name).join(' / '))}</p></section>`);
        }
        break;
      }
      case 'callout':
        parts.push(`<blockquote style="background:${token.color.surface};border:1px solid ${token.color.border};border-top:6px solid ${token.color.accent};padding:32px;border-radius:${token.radius}px;font-size:${b}px;line-height:${token.type.lineHeight};margin:0 0 28px;">${safe}</blockquote>`);
        break;
      default:
        parts.push(`<p style="${style.p}">${safe}</p>`);
    }
  }

  const html = parts.join('\n');
  const text = ir.blocks
    .map((bk) => (bk.items ? bk.items.map((x, i) => `${i + 1}. ${x.replace(/<[^>]+>/g, '')}`).join('\n') : bk.text.replace(/<[^>]+>/g, '')))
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
    const plain = b.text.replace(/<[^>]+>/g, '');
    if (b.items) {
      b.items.forEach((it, i) => units.push(`${b.ordered ? `${i + 1}.` : '•'} ${it.replace(/<[^>]+>/g, '')}`));
    } else if (plain) {
      // 按句号/问号/换行切分，避免一条推文塞太长
      units.push(...plain.split(/(?<=[。！？!?\n])/).filter((u) => u.trim()));
    }
  }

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
        for (const ch of u) {
          if (xWeight(cur + ch) > maxWeight) {
            tweets.push({ index: tweets.length + 1, text: cur, weight: xWeight(cur) });
            cur = '';
          }
          cur += ch;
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

export interface AdaptResult {
  outputs: { file: string; width?: number; height?: number }[];
  detail?: Record<string, unknown>;
}

export async function dispatch(
  platform: Platform,
  ir: ContentIR,
  plan: LayoutPlan,
  token: DesignToken,
  outDir: string
): Promise<AdaptResult> {
  fs.mkdirSync(outDir, { recursive: true });
  switch (platform) {
    case 'xhs': {
      const files = await renderPages(plan, token, outDir, 'xhs');
      return { outputs: files.map((f) => ({ file: f.file, width: f.width, height: f.height })) };
    }
    case 'wechat': {
      const { html, text } = adaptWechat(ir, plan, token);
      const htmlFile = path.join(outDir, 'wechat.html');
      const textFile = path.join(outDir, 'wechat.txt');
      fs.writeFileSync(htmlFile, `<div style="max-width:677px;margin:auto;background:${token.color.bg};padding:24px;font-family:${token.type.family},serif;">\n${html}\n</div>`);
      fs.writeFileSync(textFile, text);
      console.log(`  ✓ ${path.basename(htmlFile)} (公众号内联 HTML)`);
      console.log(`  ✓ ${path.basename(textFile)} (纯文本备份)`);
      return { outputs: [{ file: htmlFile }, { file: textFile }], detail: { htmlBytes: html.length } };
    }
    case 'x': {
      const tweets = adaptX(ir);
      const jsonFile = path.join(outDir, 'x-thread.json');
      const txtFile = path.join(outDir, 'x-thread.txt');
      fs.writeFileSync(jsonFile, JSON.stringify(tweets, null, 2));
      fs.writeFileSync(txtFile, tweets.map((t) => `【${t.index}/${tweets.length}】(${t.weight}/280)\n${t.text}`).join('\n\n———\n\n'));
      console.log(`  ✓ ${path.basename(txtFile)} (${tweets.length} 条推文)`);
      return { outputs: [{ file: jsonFile }, { file: txtFile }], detail: { tweets: tweets.length } };
    }
    case 'pdf': {
      const file = path.join(outDir, 'article.pdf');
      const r = await renderPDF(plan, token, file);
      return { outputs: [{ file: r.file }], detail: { pages: plan.pages.length } };
    }
  }
}

export function buildManifest(
  opts: { theme: string; platform: string; source?: string },
  outputs: AdaptResult['outputs'],
  detail?: Record<string, unknown>
): RenderManifest {
  return {
    engine: 'TypoForge',
    version: '0.4.0',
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
