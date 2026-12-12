// 平台注册引导：一次性注册 16 个适配器（6 完整 + 10 通用）
// 由 compiler 在模块加载时调用 registerAllPlatforms()
import { registerPlatform, supportedPlatforms } from './registry';
import { BUILTIN_ADAPTERS } from './builtin';
import { GENERIC_ADAPTERS } from './generic';

let registered = false;

export function registerAllPlatforms(): void {
  if (registered) return;
  for (const a of [...BUILTIN_ADAPTERS, ...GENERIC_ADAPTERS]) registerPlatform(a);
  registered = true;
}

export function allPlatforms(): string[] {
  registerAllPlatforms();
  return supportedPlatforms();
}
