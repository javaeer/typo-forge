// S4 生态：插件机制（自定义版式决策与语义标注规则）
// 插件是普通 .js 文件，导出 { name, onAnnotate?, onVariant? } 即可。
import * as fs from 'fs';
import * as path from 'path';
import { Block, Annotation } from './types';
import { assetDirs } from './paths';

export interface Plugin {
  name: string;
  onAnnotate?: (block: Block, annotation: Annotation) => Annotation;
  onVariant?: (block: Block, variant: string) => string;
}

export function pluginsDir(): string {
  // 同 themes：用户项目里的 plugins/ 优先，包内置的兜底
  return assetDirs('plugins')[0] || path.resolve(process.cwd(), 'plugins');
}

export function loadPlugins(): Plugin[] {
  const seen = new Set<string>();
  const files: string[] = [];
  for (const dir of assetDirs('plugins')) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
      if (seen.has(f)) continue; // 用户目录同名插件覆盖内置
      seen.add(f);
      files.push(path.join(dir, f));
    }
  }
  return files
    .map((full) => {
      try {
        const mod = require(full);
        const f = path.basename(full);
        if (!mod.name || (typeof mod.onAnnotate !== 'function' && typeof mod.onVariant !== 'function')) {
          console.warn(`  ⚠ 插件 ${f} 不符合契约（需 name + onAnnotate/onVariant），已跳过`);
          return null;
        }
        return mod as Plugin;
      } catch (e: any) {
        console.warn(`  ⚠ 插件 ${path.basename(full)} 加载失败：${e.message}，已跳过`);
        return null;
      }
    })
    .filter((p): p is Plugin => !!p);
}

export function applyAnnotatePlugins(block: Block, annotation: Annotation, plugins: Plugin[]): Annotation {
  return plugins.reduce((a, p) => (p.onAnnotate ? p.onAnnotate(block, a) : a), annotation);
}

export function applyVariantPlugins(block: Block, variant: string, plugins: Plugin[]): string {
  return plugins.reduce((v, p) => (p.onVariant ? p.onVariant(block, v) : v), variant);
}
