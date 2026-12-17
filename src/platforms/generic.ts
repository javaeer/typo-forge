// 10 个通用平台适配器（施工图 §4.5）：统一 HTML/文本 + 平台参数
// 用工厂函数批量生成 —— 新增一个通用平台 = 一行配置，不写一个新函数
import * as fs from 'fs';
import * as path from 'path';
import { PlatformAdapter, AdaptContext, AdaptResult } from '../types';

// 通用平台参数
interface GenericSpec {
  id: string;
  label: string;
  kind: 'html' | 'text';
  maxChars?: number;
  heading?: string;        // 文本类平台前缀
  separator?: string;      // 块间分隔符
}

/**
 * A1-6：把一个超长块按「句子边界 → 计数器安全切」拆成多段，避免首块超限正文全丢。
 * ① 先按中英文句末标点切句；句子本身超限才走 ② 按 Unicode 码点安全切（不切 emoji 代理对）。
 * 确定性：同样的输入永远得到同样的切分，无随机、无平台状态。
 */
function splitOversize(line: string, max: number): string[] {
  if (line.length <= max) return [line];
  // 句末标点后切（保留标点）；中英文常用终结符
  const sentences = line.match(/[^。！？!?；;]*[。！？!?；;]+|[^。！？!?；;]+$/g) || [line];
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if ((buf + s).length <= max) { buf += s; continue; }
    if (buf) { out.push(buf); buf = ''; }
    if (s.length <= max) { buf = s; continue; }
    // 单句仍超限：按码点安全切成 max 大小的段
    const cps = Array.from(s);
    for (let i = 0; i < cps.length; i += max) out.push(cps.slice(i, i + max).join(''));
  }
  if (buf) out.push(buf);
  return out.length ? out : [line];
}

// 通用适配器工厂：参数 → 完整 PlatformAdapter
function genericAdapter(spec: GenericSpec): PlatformAdapter {
  return {
    id: spec.id,
    label: spec.label,
    kind: spec.kind,
    maxChars: spec.maxChars,
    async render(ctx: AdaptContext): Promise<AdaptResult> {
      const { ir, plan, token, outDir } = ctx;
      if (spec.kind === 'text') {
        // A3 规范化降级：复用与公众号/推文串同一份 blockPlain —— 它会摊平嵌套引用、
        // 处理表格/指令块/定义列表/脚注/列表树，不再用正则裸剥标签丢内容。
        const { blockPlain } = require('../adapters') as typeof import('../adapters');
        const sep = spec.separator || '\n\n';
        let lines = ir.blocks.map((b) => blockPlain(b)).filter(Boolean);
        // A1-6：单块超限不得让正文整块消失。按「完整块 → 按句拆 → 按计数器安全切」三级处理，
        // 先把超长块拆成若干句片段，后续块级累加就能正常容纳。
        const maxChars = spec.maxChars;
        if (maxChars) lines = lines.flatMap((line) => splitOversize(line, maxChars));
        let text = lines.join(sep);
        if (spec.heading) text = `${spec.heading}\n\n${text}`;
        if (spec.maxChars && text.length > spec.maxChars) {
          // 按块边界截断，不切断块中间；剩余块数显式告知，避免"悄悄截断"的假成功。
          let cut = '';
          let kept = 0;
          for (const line of lines) {
            if ((cut + (cut ? sep : '') + line).length > spec.maxChars) break;
            cut += (cut ? sep : '') + line;
            kept++;
          }
          const dropped = lines.length - kept;
          text = (spec.heading ? spec.heading + '\n\n' : '') + cut
            + (dropped > 0 ? `\n\n…（受平台 ${spec.maxChars} 字限制，已省略 ${dropped} 个内容块；完整版请用公众号/Markdown 平台）` : '');
        }
        const file = path.join(outDir, `${spec.id}.txt`);
        fs.writeFileSync(file, text);
        console.log(`  ✓ ${path.basename(file)} (通用文本 · ${text.length} 字)`);
        return { outputs: [{ file }], detail: { chars: text.length } };
      }
      // A3 通用 HTML：照完整 html 平台的做法——字体 base64 真内嵌（离开本机仍有字形），
      // 每页用 noFace token 避免把 @font-face 链接到假域名，包一层独立文档而非文档套文档。
      const { buildHTML } = require('../renderer') as typeof import('../renderer');
      const { embedFontFaceCSS } = require('../design/subsets') as typeof import('../design/subsets');
      const faceCSS = embedFontFaceCSS(token.fontFace || '');
      const noFace = { ...token, fontFace: '' };
      const pages = plan.pages.map((pg, i) => buildHTML(pg, noFace, i + 1, plan.pages.length, 1));
      const file = path.join(outDir, `${spec.id}.html`);
      const title = ir.meta.title || spec.label;
      const head = `<meta charset="utf-8"><title>${title}</title>` + (faceCSS ? `<style>${faceCSS}</style>` : '');
      fs.writeFileSync(file, `<!DOCTYPE html><html lang="zh-CN"><head>${head}</head><body style="margin:0;background:#eee;display:flex;flex-direction:column;align-items:center;gap:24px;padding:24px">${pages.map((p) => p.replace(/width:\d+px/g, 'width:100%')).join('')}</body></html>`);
      console.log(`  ✓ ${path.basename(file)} (通用 HTML · ${pages.length} 页 · 字体内嵌 ${faceCSS ? '是' : '否'})`);
      return { outputs: [{ file }], detail: { pages: pages.length, fontsEmbedded: !!faceCSS } };
    },
  };
}

// 10 个通用平台：一行一个，扩展只需加一行
const SPECS: GenericSpec[] = [
  { id: 'weibo', label: '微博', kind: 'text', maxChars: 2000, heading: '' },
  { id: 'zhihu', label: '知乎', kind: 'html' },
  { id: 'juejin', label: '掘金', kind: 'html' },
  { id: 'toutiao', label: '今日头条', kind: 'html' },
  { id: 'csdn', label: 'CSDN', kind: 'html' },
  { id: 'bilibili', label: 'B站动态', kind: 'text', maxChars: 1000 },
  { id: 'linkedin', label: 'LinkedIn', kind: 'text', maxChars: 3000 },
  { id: 'telegram', label: 'Telegram', kind: 'text', maxChars: 4096 },
  { id: 'xhs-text', label: '小红书 · 纯文本', kind: 'text', maxChars: 1000 },
  { id: 'threads', label: 'Threads', kind: 'text', maxChars: 500 },
];

export const GENERIC_ADAPTERS: PlatformAdapter[] = SPECS.map(genericAdapter);
