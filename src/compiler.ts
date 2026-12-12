// 编译流水线编排：源文件 → IR → 标注 → 计划 → 渲染 → 产物
import * as fs from 'fs';
import * as path from 'path';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest } from './types';
import { parseMarkdown } from './parser';
import { annotateAll } from './annotator';
import { buildPlan } from './layout';
import { renderPages } from './renderer';

const VERSION = '0.1.0';

export function loadTheme(idOrPath: string): DesignToken {
  const direct = path.resolve(idOrPath);
  const file = fs.existsSync(direct) && fs.statSync(direct).isFile()
    ? direct
    : path.resolve(process.cwd(), 'themes', `${idOrPath}.json`);
  if (!fs.existsSync(file)) throw new Error(`找不到主题：${idOrPath}`);
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as DesignToken;
}

export function compileToPlan(md: string, token: DesignToken, source?: string): { ir: ContentIR; plan: LayoutPlan } {
  const ir = parseMarkdown(md, source);
  const blocks = annotateAll(ir.blocks);
  const plan = buildPlan(blocks, token);
  return { ir: { ...ir, blocks }, plan };
}

export async function compileAndRender(
  md: string,
  opts: { theme: string; platform: string; outDir: string; source?: string }
): Promise<RenderManifest> {
  const token = loadTheme(opts.theme);
  const { ir, plan } = compileToPlan(md, token, opts.source);
  console.log(`  解析：${ir.blocks.length} 个块 / 主题 ${token.name} / 平台 ${opts.platform}`);
  console.log(`  分页：${plan.pages.length} 页，约束 [${plan.constraints.join(', ')}]`);

  const outputs = await renderPages(plan, token, opts.outDir, opts.platform);

  return {
    engine: 'TypoForge',
    version: VERSION,
    theme: token.id,
    platform: opts.platform,
    input: opts.source || 'stdin',
    deterministic: true,
    outputs: outputs.map((o) => ({ ...o, file: path.relative(process.cwd(), o.file) })),
    generatedAt: new Date(0).toISOString(), // 固定时间戳，保证 manifest 确定性
    note: '零 AI / 纯规则 / 离线生成',
  };
}
