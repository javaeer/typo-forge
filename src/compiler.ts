// 编译流水线编排：源文件 → IR → 标注 → 计划 → 平台分发 → 产物
import * as fs from 'fs';
import * as path from 'path';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest } from './types';
import { parseMarkdown } from './parser';
import { annotateAll } from './annotator';
import { buildPlan } from './layout';
import { dispatch, buildManifest, Platform } from './adapters';

export const VERSION = '0.2.0';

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

  const result = await dispatch(opts.platform as Platform, ir, plan, token, opts.outDir);
  const manifest = buildManifest(
    { theme: opts.theme, platform: opts.platform, source: opts.source },
    result.outputs,
    result.detail
  );
  fs.writeFileSync(path.join(opts.outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
