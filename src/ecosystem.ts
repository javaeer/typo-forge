// S4 生态：主题包（导出 / 导入 / 校验）与品牌资产
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { DesignToken } from './types';
import { assetDirs, resolveAsset, searchedHint } from './paths';

const PACKAGE_VERSION = 1;

export interface ThemePackage {
  format: 'typoforge-theme';
  version: number;
  checksum: string;
  token: DesignToken;
}

export function checksum(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
}

export function themesDir(): string {
  // 单路径版本：给需要"一个目录"的老调用方用；多目录合成请用 assetDirs('themes')
  return assetDirs('themes')[0] || path.resolve(process.cwd(), 'themes');
}

export function listThemes(): DesignToken[] {
  const seen = new Set<string>();
  const out: DesignToken[] = [];
  // 用户项目里的 themes/ 优先，同名文件覆盖内置的（assetDirs 已按优先级排序）
  for (const dir of assetDirs('themes')) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      if (seen.has(f)) continue;
      seen.add(f);
      out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as DesignToken);
    }
  }
  return out;
}

// 校验主题契约完整性
export function validateTheme(token: any): string[] {
  const errors: string[] = [];
  const need = (cond: boolean, msg: string) => { if (!cond) errors.push(msg); };
  need(!!token.id && typeof token.id === 'string', '缺少 id');
  need(!!token.name, '缺少 name');
  need(!!token.color && ['bg', 'fg', 'muted', 'accent', 'surface', 'border'].every((k) => token.color?.[k]), 'color 不完整');
  need(!!token.type && typeof token.type.family === 'string' && Array.isArray(token.type.scale) && token.type.scale.length >= 5, 'type 不完整（需 family + 至少5级字阶）');
  need(!!token.space && typeof token.space.cardPadding === 'number', 'space 不完整');
  need(!!token.canvas && token.canvas.width > 0 && token.canvas.height > 0, 'canvas 不完整');
  need(!!token.chrome && typeof token.chrome.brand === 'string', 'chrome 不完整');
  return errors;
}

export function exportTheme(idOrPath: string, outFile: string): string {
  const tokenPath = path.resolve(idOrPath);
  const file = fs.existsSync(tokenPath) && fs.statSync(tokenPath).isFile()
    ? tokenPath
    : path.join(themesDir(), `${idOrPath}.json`);
  if (!fs.existsSync(file)) throw new Error(`找不到主题：${idOrPath}`);
  const token = JSON.parse(fs.readFileSync(file, 'utf-8')) as DesignToken;
  const errors = validateTheme(token);
  if (errors.length) throw new Error(`主题校验失败：${errors.join('; ')}`);

  const pkg: ThemePackage = {
    format: 'typoforge-theme',
    version: PACKAGE_VERSION,
    checksum: checksum(token),
    token,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(pkg, null, 2));
  return outFile;
}

export function importTheme(pkgFile: string): DesignToken {
  const raw = fs.readFileSync(pkgFile, 'utf-8');
  let pkg: ThemePackage;
  try {
    pkg = JSON.parse(raw);
  } catch {
    throw new Error('主题包不是合法 JSON');
  }
  if (pkg.format !== 'typoforge-theme') throw new Error('不是 TypoForge 主题包格式');
  if (pkg.version !== PACKAGE_VERSION) throw new Error(`主题包版本不兼容：${pkg.version}`);
  const errors = validateTheme(pkg.token);
  if (errors.length) throw new Error(`主题内容校验失败：${errors.join('; ')}`);
  if (checksum(pkg.token) !== pkg.checksum) throw new Error('校验和不匹配：主题包可能已损坏或被篡改');

  const dir = themesDir();
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${pkg.token.id}.json`);
  fs.writeFileSync(target, JSON.stringify(pkg.token, null, 2));
  return pkg.token;
}

// ---------- 品牌资产：团队级覆盖层 ----------

export interface BrandAsset {
  id: string;
  name: string;
  accent?: string;
  brandLine?: string;      // 覆盖页眉品牌文字
  footerLine?: string;     // 覆盖页脚文字
  extends?: string;        // 基于哪个主题
}

export function brandsDir(): string {
  return assetDirs('brands')[0] || path.resolve(process.cwd(), 'brands');
}

export function listBrands(): BrandAsset[] {
  const seen = new Set<string>();
  const out: BrandAsset[] = [];
  for (const dir of assetDirs('brands')) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      if (seen.has(f)) continue;
      seen.add(f);
      out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as BrandAsset);
    }
  }
  return out;
}

export function loadBrand(id: string): BrandAsset {
  const file = resolveAsset('brands', `${id}.json`);
  if (!file) {
    throw new Error(`找不到品牌资产：${id}\n${searchedHint('brands', `${id}.json`)}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as BrandAsset;
}

// 把品牌覆盖层应用到主题（只覆盖显式声明的字段）
export function applyBrand(token: DesignToken, brand: BrandAsset): DesignToken {
  const chrome = { ...token.chrome };   // 保留 coverKicker 等扩展字段，别重建对象把它们抹掉
  if (brand.brandLine !== undefined) chrome.brand = brand.brandLine;   // '' = 显式移除，不能被 || 吞掉
  if (brand.footerLine !== undefined) chrome.footer = brand.footerLine;
  return {
    ...token,
    color: { ...token.color, ...(brand.accent ? { accent: brand.accent } : {}) },
    chrome,
  };
}
