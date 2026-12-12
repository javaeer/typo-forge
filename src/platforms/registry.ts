// 平台注册表（施工图 §4.5）—— 新增平台不改 dispatch 主逻辑
// 开闭原则：对扩展开放（实现 PlatformAdapter 并注册），对修改关闭（dispatch 不动）
import * as fs from 'fs';
import * as path from 'path';
import { PlatformAdapter, AdaptContext, AdaptResult, OutputKind } from '../types';

const REGISTRY = new Map<string, PlatformAdapter>();

export function registerPlatform(adapter: PlatformAdapter): void {
  if (REGISTRY.has(adapter.id)) throw new Error(`平台 id 重复：${adapter.id}`);
  if (!adapter.id || !adapter.label) throw new Error('平台 id / label 不能为空');
  REGISTRY.set(adapter.id, adapter);
}

export function getPlatform(id: string): PlatformAdapter | undefined {
  return REGISTRY.get(id);
}

export function supportedPlatforms(): string[] {
  return [...REGISTRY.keys()];
}

export function platformInfo(): { id: string; label: string; kind: OutputKind }[] {
  return [...REGISTRY.values()].map((a) => ({ id: a.id, label: a.label, kind: a.kind }));
}

export async function dispatch(id: string, ctx: AdaptContext): Promise<AdaptResult> {
  const adapter = REGISTRY.get(id);
  if (!adapter) throw new Error(`未注册平台：${id}（可用：${supportedPlatforms().join(', ')}）`);
  fs.mkdirSync(ctx.outDir, { recursive: true });
  return adapter.render(ctx);
}

// 供测试/插件用：清空注册表后重建（不影响生产路径）
export function resetRegistry(): void {
  REGISTRY.clear();
}
