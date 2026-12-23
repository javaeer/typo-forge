// 6 个完整平台适配器（施工图 §4.5）：有平台专属规则，逐个验收
// 迁移自原 adapters.ts 的 dispatch，行为保持一致（四端确定性基线不变）
import * as fs from 'fs';
import * as path from 'path';
import { PlatformAdapter, AdaptContext, AdaptResult } from '../types';
import { renderPages, renderPDF } from '../renderer';
import { adaptWechat, adaptX } from '../adapters';

// 小红书：3:4 卡片 PNG
const xhs: PlatformAdapter = {
  id: 'xhs', label: '小红书 · 3:4 卡片', kind: 'image',
  async render({ plan, token, outDir, onStage }): Promise<AdaptResult> {
    const files = await renderPages(plan, token, outDir, 'xhs', onStage
      ? (done, total) => onStage('渲染', `${done} / ${total} 页`)
      : undefined);
    return { outputs: files.map((f) => ({ file: f.file, width: f.width, height: f.height })) };
  },
};

// 公众号：全内联样式 HTML + 纯文本备份
const wechat: PlatformAdapter = {
  id: 'wechat', label: '微信公众号 · 内联 HTML', kind: 'html',
  async render({ ir, plan, token, outDir }): Promise<AdaptResult> {
    const { html, text } = adaptWechat(ir, plan, token);
    const htmlFile = path.join(outDir, 'wechat.html');
    const textFile = path.join(outDir, 'wechat.txt');
    fs.writeFileSync(htmlFile, `<div style="max-width:677px;margin:auto;background:${token.color.bg};padding:24px;font-family:${token.type.family},serif;">\n${html}\n</div>`);
    fs.writeFileSync(textFile, text);
    console.log(`  ✓ ${path.basename(htmlFile)} (公众号内联 HTML)`);
    console.log(`  ✓ ${path.basename(textFile)} (纯文本备份)`);
    return { outputs: [{ file: htmlFile }, { file: textFile }], detail: { htmlBytes: html.length } };
  },
};

// X/Twitter：按 CJK=2 计数拆推文串
const x: PlatformAdapter = {
  id: 'x', label: 'X / Twitter · 推文串', kind: 'text', maxChars: 280,
  async render({ ir, outDir }): Promise<AdaptResult> {
    const tweets = adaptX(ir);
    const jsonFile = path.join(outDir, 'x-thread.json');
    const txtFile = path.join(outDir, 'x-thread.txt');
    fs.writeFileSync(jsonFile, JSON.stringify(tweets, null, 2));
    fs.writeFileSync(txtFile, tweets.map((t) => `【${t.index}/${tweets.length}】(${t.weight}/280)\n${t.text}`).join('\n\n———\n\n'));
    console.log(`  ✓ ${path.basename(txtFile)} (${tweets.length} 条推文)`);
    return { outputs: [{ file: jsonFile }, { file: txtFile }], detail: { tweets: tweets.length } };
  },
};

// PDF：A4 矢量
const pdf: PlatformAdapter = {
  id: 'pdf', label: 'PDF · A4 矢量', kind: 'pdf',
  async render({ plan, token, outDir }): Promise<AdaptResult> {
    const file = path.join(outDir, 'article.pdf');
    const r = await renderPDF(plan, token, file);
    return { outputs: [{ file: r.file }], detail: { pages: plan.pages.length } };
  },
};

// Markdown：源码回吐（确定性、便于 diff）
const md: PlatformAdapter = {
  id: 'md', label: 'Markdown · 源码回吐', kind: 'data',
  async render({ ir, outDir }): Promise<AdaptResult> {
    const file = path.join(outDir, 'source.md');
    const lines: string[] = [];
    // 引用容器的回吐：子块逐块还原并补回 `> ` 前缀 ——
    // 只吐 b.text 会把引用里的表格整段丢掉，"导出再喂回"就不再无损
    const { blockToMarkdown, blockToEditable } = require('../binding') as typeof import('../binding');
    const emitQuote = (b: any, depth: number): string[] => {
      const pre = '> '.repeat(depth);
      const out: string[] = [];
      (b.children as any[]).forEach((c, idx) => {
        // 子块之间补一行空 `>`：不补就等于把两段粘成一段，回吐就不算无损
        if (idx > 0) out.push(pre.trimEnd());
        if (c.type === 'quote' && c.children?.length) out.push(...emitQuote(c, depth + 1));
        else out.push(...blockToMarkdown(c, blockToEditable(c)).map((l: string) => (l.trim() === '' ? pre.trimEnd() : pre + l)));
      });
      return out;
    };
    for (const b of ir.blocks) {
      if (b.type === 'heading') lines.push(`${'#'.repeat(b.level || 1)} ${b.text}`);
      else if (b.type === 'chart') {
        // block.text 是 parser 保留的图表原文（CSV/JSON），直接回吐保证无损
        lines.push('```chart ' + (b.chart?.type || 'bar'), b.text || '', '```');
      } else if (b.type === 'directive' && b.directive) {
        // 指令块原样回吐成 ::: 栅栏，保证「导出再喂回」不变形
        const d = b.directive;
        lines.push(`:::${d.kind}${d.value ? ' ' + d.value : ''}`);
        if (d.kind === 'steps') lines.push(...d.items);
        else if (d.kind === 'stat') lines.push(d.label, ...(d.note ? [d.note] : []));
        else lines.push(...b.text.split('\n'));
        lines.push(':::');
      } else if (b.items) lines.push(...b.items.map((it) => `- ${it}`));
      else if (b.type === 'quote' && b.children?.length) lines.push(...emitQuote(b, 1));
      else if (b.type === 'quote') lines.push(`> ${b.text}`);
      else if (b.type === 'divider') lines.push('---');
      else lines.push(b.text);
      lines.push('');
    }
    fs.writeFileSync(file, lines.join('\n'));
    console.log(`  ✓ ${path.basename(file)} (源码回吐)`);
    return { outputs: [{ file }] };
  },
};

// HTML：完整独立网页（内嵌 CSS，可直接在浏览器打开）
//
// 字体在这里是**真内嵌 base64**：产物是要交给别人的文件，字体必须在文件里（施工图 §22.5）。
// 逐页内嵌会把 8.8MB 复制 22 遍，所以页内的 @font-face 先清空，统一在 <head> 里放一份。
const html: PlatformAdapter = {
  id: 'html', label: 'HTML · 完整网页', kind: 'html',
  async render({ ir, plan, token, outDir }): Promise<AdaptResult> {
    const { buildHTML } = require('../renderer') as typeof import('../renderer');
    const { embedFontFaceCSS } = require('../design/subsets') as typeof import('../design/subsets');
    const file = path.join(outDir, 'article.html');
    const faceCSS = embedFontFaceCSS(token.fontFace || '');
    const noFace = { ...token, fontFace: '' };
    const pages = plan.pages.map((pg, i) => buildHTML(pg, noFace, i + 1, plan.pages.length, 1));
    const head = `<meta charset="utf-8"><title>${ir.meta.title || 'TypoForge'}</title>`
      + (faceCSS ? `<style>${faceCSS}</style>` : '');
    fs.writeFileSync(file, `<!DOCTYPE html><html lang="zh-CN"><head>${head}</head><body style="margin:0;background:#eee;display:flex;flex-direction:column;align-items:center;gap:24px;padding:24px">${pages.map((p) => p.replace(/width:\d+px/g, 'width:100%')).join('')}</body></html>`);
    const mb = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
    console.log(`  ✓ ${path.basename(file)} (完整网页 · 字体已内嵌 ${mb}MB)`);
    return { outputs: [{ file }], detail: { pages: pages.length, fontsEmbedded: !!faceCSS } };
  },
};

export const BUILTIN_ADAPTERS: PlatformAdapter[] = [xhs, wechat, x, pdf, md, html];
