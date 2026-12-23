// 宿主机字体接入：枚举系统字体 + 本地字体文件内嵌（--font / --font-file 的底层）
//
// 这个文件**不是**出图的主字体路径 —— 主路径是 design/subsets.ts：
// 构建期预生成子集 + 运行时 page.route 供字节（施工图 §22）。
//
// 历史更正（v1.2 实测）：这里原有一句注释写着"字体必须 base64 内嵌，否则换台机器就掉字体"。
// 结论一半对一半错：setContent 的页面确实读不到 file://，但**不必** base64 ——
// page.route 走网络栈拦截，不受同源限制。那句注释的来历与推翻过程见施工图 §22.7。
// 保留本文件是为了「用户自己的字体」这条路：他的 .ttf 不在我们的预生成子集里，
// 只能就地读盘内嵌（或交给 route，但那要用户先注册路由）。
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { safeLocalAsset } from '../assets';

// S1：字体文件白名单与体积上限（Studio 传入 roots 时再叠加根目录约束）
export const FONT_FILE_EXTS = ['.woff2', '.woff', '.otf', '.ttf', '.ttc'];
export const FONT_FILE_MAX = 20 * 1024 * 1024;

/** CSS 字符串字面量转义（S8：族名里的引号/反斜杠/换行不能逃出 "..."） */
export function cssString(s: string): string {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n\f]/g, ' ');
}

export interface HostFont {
  family: string;
  style?: string;
  file?: string;
  cjk: boolean;
}

// 中文字体常见名（用于标记，不用于过滤决策）
const CJK_HINTS = [
  'cjk', 'noto sans sc', 'noto serif sc', 'source han', 'hei', 'song', 'kai', 'ming',
  'pingfang', 'hiragino', 'stheiti', 'songti', 'yuanti', 'wqy', 'wenquanyi',
  'microsoft yahei', 'simsun', 'simhei', 'kaiti', 'fangsong', '苹方', '思源',
];

function looksCJK(name: string): boolean {
  const n = name.toLowerCase();
  return CJK_HINTS.some((h) => n.includes(h));
}

/**
 * 枚举宿主机字体。三平台分别走不同来源，失败一律返回空数组（不抛错，不阻塞渲染）
 */
export function listHostFonts(): HostFont[] {
  const out: HostFont[] = [];
  const plat = process.platform;

  // 1) 首选 fontconfig（Linux 标配，macOS 装了 fontconfig 也有，最可靠）
  try {
    const raw = execFileSync('fc-list', ['--format', '%{family}|%{style}|%{file}\n'], {
      encoding: 'utf-8',
      timeout: 15000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const seen = new Set<string>();
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      const [families, style, file] = line.split('|');
      if (!families) continue;
      // fc-list 的 family 可能是 "Noto Serif CJK SC,思源宋体" 逗号分隔多别名
      for (const fam of families.split(',').map((f) => f.trim())) {
        if (!fam || seen.has(fam)) continue;
        seen.add(fam);
        out.push({ family: fam, style, file, cjk: looksCJK(fam) });
      }
    }
    if (out.length) return out;
  } catch { /* 无 fontconfig，走平台后备 */ }

  // 2) macOS 无 fontconfig：枚举字体目录 + 文件名启发
  if (plat === 'darwin') {
    const dirs = [
      '/System/Library/Fonts',
      '/System/Library/Fonts/Supplemental',
      '/Library/Fonts',
      path.join(process.env.HOME || '', 'Library/Fonts'),
    ];
    for (const d of dirs) {
      try {
        for (const f of fs.readdirSync(d)) {
          if (!/\.(ttf|otf|ttc|woff2?)$/i.test(f)) continue;
          const family = f.replace(/\.(ttf|otf|ttc|woff2?)$/i, '').replace(/[-_]/g, ' ');
          if (out.some((x) => x.family === family)) continue;
          out.push({ family, file: path.join(d, f), cjk: looksCJK(family) });
        }
      } catch { /* 目录不可读，跳过 */ }
    }
    return out;
  }

  // 3) Windows：枚举系统字体目录
  if (plat === 'win32') {
    const d = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
    try {
      for (const f of fs.readdirSync(d)) {
        if (!/\.(ttf|otf|ttc)$/i.test(f)) continue;
        const family = f.replace(/\.(ttf|otf|ttc)$/i, '').replace(/[-_]/g, ' ');
        out.push({ family, file: path.join(d, f), cjk: looksCJK(family) });
      }
    } catch { /* ignore */ }
    return out;
  }

  return out;
}

// 字体文件 → MIME
function fontMime(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.woff2': return 'font/woff2';
    case '.woff': return 'font/woff';
    case '.otf': return 'font/otf';
    case '.ttc': return 'font/collection';
    default: return 'font/ttf';
  }
}

/**
 * 从本地字体文件生成 @font-face CSS（base64 内嵌）
 * family 缺省用文件名推导
 */
export function fontFaceFromFile(
  file: string, family?: string, weight = 400, style = 'normal', opts?: { roots?: string[] }
): { css: string; family: string } {
  const p = safeLocalAsset(file, {
    roots: opts?.roots, exts: FONT_FILE_EXTS, maxBytes: FONT_FILE_MAX, label: '字体文件',
  });
  const ext = path.extname(p);
  const fam = family || path.basename(p, ext).replace(/[-_]/g, ' ');
  const b64 = fs.readFileSync(p).toString('base64');
  const css = `@font-face{font-family:"${cssString(fam)}";src:url(data:${fontMime(ext)};base64,${b64}) format("${ext.replace('.', '')}");font-weight:${weight};font-style:${style};font-display:block;}`;
  return { css, family: fam };
}

/** 多个字体文件合并成一段 @font-face CSS */
export function fontFaceFromFiles(files: string[], family?: string, opts?: { roots?: string[] }): { css: string; family: string } {
  if (!files.length) throw new Error('未指定字体文件');
  const parts: string[] = [];
  let fam = family || '';
  for (const f of files) {
    const r = fontFaceFromFile(f, fam || undefined, 400, 'normal', opts);
    if (!fam) fam = r.family;
    parts.push(r.css);
  }
  return { css: parts.join('\n'), family: fam };
}

/** 按族名在宿主机里找可用字体文件（用于 --font 直接给族名时自动内嵌） */
export function findFontFiles(family: string, host?: HostFont[]): string[] {
  const fonts = host || listHostFonts();
  const target = family.toLowerCase().replace(/\s+/g, '');
  return fonts
    .filter((f) => f.file && f.family.toLowerCase().replace(/\s+/g, '') === target)
    .map((f) => f.file as string)
    .filter((f, i, arr) => arr.indexOf(f) === i);
}

/** 字体回退栈：把用户字体放在最前，后面挂上确定性兜底 */
export function fontStack(family: string, kind: 'serif' | 'sans' | 'mono'): string {
  const fallback =
    kind === 'mono'
      ? `"Noto Sans Mono CJK SC","SF Mono",Menlo,Consolas,monospace`
      : kind === 'sans'
      ? `"Noto Sans CJK SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif`
      : `"Noto Serif CJK SC","Songti SC","SimSun",serif`;
  return `"${cssString(family)}",${fallback}`;
}
