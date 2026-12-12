// 编译流水线编排：源文件 → IR → 标注 → 计划 → 平台分发 → 产物
import * as fs from 'fs';
import * as path from 'path';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest } from './types';
import { parseMarkdown } from './parser';
import { annotateAll } from './annotator';
import { buildPlan } from './layout';
import { dispatch, buildManifest, Platform } from './adapters';
import { loadPlugins } from './plugin';
import { loadBrand, applyBrand } from './ecosystem';
import { registerAllPlatforms } from './platforms';
import { applyOverrides, ApplyOptions } from './design/override';

// 平台注册表在模块加载时初始化一次（16 个适配器）
registerAllPlatforms();

import { VERSION } from './version';
export { VERSION };

// 解析主题 + 叠加命令行覆盖（画幅/纸张/配色/字体），并打印覆盖说明
export function resolveToken(opts: ApplyOptions & { theme: string; brand?: string }): DesignToken {
  const base = loadTheme(opts.theme, opts.brand);
  const { token, notes } = applyOverrides(base, opts);
  for (const n of notes) console.log(`  覆盖：${n}`);
  return token;
}

export function loadTheme(idOrPath: string, brand?: string): DesignToken {
  const direct = path.resolve(idOrPath);
  const file = fs.existsSync(direct) && fs.statSync(direct).isFile()
    ? direct
    : path.resolve(process.cwd(), 'themes', `${idOrPath}.json`);
  if (!fs.existsSync(file)) throw new Error(`找不到主题：${idOrPath}`);
  const token = JSON.parse(fs.readFileSync(file, 'utf-8')) as DesignToken;
  return brand ? applyBrand(token, loadBrand(brand)) : token;
}

export function compileToPlan(
  md: string,
  token: DesignToken,
  source?: string,
  opts?: { plugins?: boolean }
): { ir: ContentIR; plan: LayoutPlan } {
  // 插件（默认关闭，显式开启才加载，保证默认路径的确定性）
  const plugins = opts?.plugins ? loadPlugins() : [];
  if (plugins.length) console.log(`  插件：已加载 ${plugins.length} 个 [${plugins.map((p) => p.name).join(', ')}]`);

  const ir = parseMarkdown(md, source);
  const blocks = annotateAll(ir.blocks, plugins);
  const plan = buildPlan(blocks, token, plugins);
  return { ir: { ...ir, blocks }, plan };
}

export async function compileAndRender(
  md: string,
  opts: {
    theme: string; platform: string; outDir: string; source?: string; brand?: string; plugins?: boolean;
    ratio?: string; size?: string; paper?: string;
    accent?: string; bg?: string; fg?: string; muted?: string; surface?: string; border?: string;
    font?: string; fontFamily?: string; fontFiles?: string[]; mono?: string;
  }
): Promise<RenderManifest> {
  const token = resolveToken(opts);
  const { ir, plan } = compileToPlan(md, token, opts.source, { plugins: opts.plugins });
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
