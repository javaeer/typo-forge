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
        // 文本类：块转纯文本，带字数上限标记
        const sep = spec.separator || '\n\n';
        const lines = ir.blocks.map((b) => {
          const raw = b.items ? b.items.map((it) => `- ${it.replace(/<[^>]+>/g, '')}`).join('\n')
            : b.text.replace(/<[^>]+>/g, '');
          return raw;
        }).filter(Boolean);
        let text = lines.join(sep);
        if (spec.heading) text = `${spec.heading}\n\n${text}`;
        if (spec.maxChars && text.length > spec.maxChars) {
          text = text.slice(0, spec.maxChars - 1) + '…';
        }
        const file = path.join(outDir, `${spec.id}.txt`);
        fs.writeFileSync(file, text);
        console.log(`  ✓ ${path.basename(file)} (通用文本 · ${text.length} 字)`);
        return { outputs: [{ file }], detail: { chars: text.length } };
      }
      // HTML 类：复用渲染层的卡片 HTML，输出单文件
      const { buildHTML } = require('../renderer') as typeof import('../renderer');
      const pages = plan.pages.map((pg, i) => buildHTML(pg, token, i + 1, plan.pages.length, 1));
      const file = path.join(outDir, `${spec.id}.html`);
      const title = ir.meta.title || spec.label;
      fs.writeFileSync(file, `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:#f0f0f0;display:flex;flex-direction:column;align-items:center;gap:20px;padding:20px">${pages.join('')}</body></html>`);
      console.log(`  ✓ ${path.basename(file)} (通用 HTML · ${pages.length} 页)`);
      return { outputs: [{ file }], detail: { pages: pages.length } };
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
