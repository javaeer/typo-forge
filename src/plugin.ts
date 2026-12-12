// S4 生态：插件机制（自定义版式决策与语义标注规则）
// 插件是普通 .js 文件，导出 { name, onAnnotate?, onVariant? } 即可。
import * as fs from 'fs';
import * as path from 'path';
import { Block, Annotation } from './types';

export interface Plugin {
  name: string;
  onAnnotate?: (block: Block, annotation: Annotation) => Annotation;
  onVariant?: (block: Block, variant: string) => string;
}

export function pluginsDir(): string {
  return path.resolve(process.cwd(), 'plugins');
}

export function loadPlugins(): Plugin[] {
  const dir = pluginsDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => {
      try {
        const mod = require(path.join(dir, f));
        if (!mod.name || (typeof mod.onAnnotate !== 'function' && typeof mod.onVariant !== 'function')) {
          console.warn(`  ⚠ 插件 ${f} 不符合契约（需 name + onAnnotate/onVariant），已跳过`);
          return null;
        }
        return mod as Plugin;
      } catch (e: any) {
        console.warn(`  ⚠ 插件 ${f} 加载失败：${e.message}，已跳过`);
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
