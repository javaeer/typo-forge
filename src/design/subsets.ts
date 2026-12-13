// 字体层：预生成子集 + 运行时 route 供字节（施工图 §22）
//
// 为什么不能让页面直接引用字体文件：
//   page.setContent() 的页面位于 about:blank，@font-face 里的 file:// 与相对路径
//   都会被安全策略拦掉（这就是 design/fonts.ts 开头那句老注释的真实来历）。
//   但 page.route 走的是网络栈拦截，不受同源限制 —— 一条假域名 + fulfill 即可。
//
// 于是分工是：
//   构建期  scripts/build-fonts.py 用 pyftsubset 裁出 7558 字，产物进 assets/fonts/
//   运行期  这里生成 @font-face（指向假域名），renderer 注册 route 把字节喂回去
//   用户机  零依赖、零 python、零下载；字体不进 HTML，单页体积不涨
//
// 唯一的例外是 html 平台：产物要交给别人，字体必须在文件里，走 base64 真内嵌。
import * as fs from 'fs';
import * as path from 'path';
import { Block, DesignToken } from '../types';
import { resolveAsset } from '../paths';

/** 字体 URL 的假域名：只在 playwright 的 route 里存在，永不出网 */
export const FONT_URL_BASE = 'https://typoforge.local/fonts/';
/** route 匹配的 glob（与 FONT_URL_BASE 同源，改一处两处一起改） */
export const FONT_URL_GLOB = `${FONT_URL_BASE}*`;

export interface SubsetFace {
  id: string;
  family: string;
  weight: number;
  style: string;
  file: string;
  bytes: number;
  sha256: string;
  source: string;
}

export interface SubsetManifest {
  version: string;
  charset: { file: string; count: number; level: string; sha256: string };
  faces: SubsetFace[];
}

// 单色衬线/黑体/等宽的默认族名：主题没写 sansFamily 时渲染层用的就是它
const DEFAULT_SANS = 'Noto Sans CJK SC';
const MONO_ALIAS = 'TypoForge Mono';

let manifestCache: SubsetManifest | null | undefined;
let coverageCache: Set<string> | null | undefined;

/** 字体目录：优先当前项目的 assets/fonts（可覆盖），回落到包内置 */
export function subsetDir(): string | undefined {
  const p = resolveAsset('fonts', 'manifest.json');
  return p ? path.dirname(p) : undefined;
}

/**
 * 读取字形清单。缺清单返回 null（不是抛错）——
 * 没有子集时排版仍能跑（回落到系统字体），但调用方必须告警，不许静默。
 */
export function fontManifest(): SubsetManifest | null {
  if (manifestCache !== undefined) return manifestCache;
  const file = resolveAsset('fonts', 'manifest.json');
  if (!file) { manifestCache = null; return null; }
  try {
    manifestCache = JSON.parse(fs.readFileSync(file, 'utf-8')) as SubsetManifest;
  } catch {
    manifestCache = null;
  }
  return manifestCache;
}

/** 供 route 使用：URL 里的文件名 → 磁盘绝对路径（白名单，防目录穿越） */
export function faceFileFromUrl(url: string): string | undefined {
  const dir = subsetDir();
  const mf = fontManifest();
  if (!dir || !mf) return undefined;
  const name = path.basename(new URL(url).pathname);
  const face = mf.faces.find((f) => f.file === name);
  return face ? path.join(dir, face.file) : undefined;
}

/** 子集覆盖的字符集（缺清单时为 null） */
export function subsetCoverage(): Set<string> | null {
  if (coverageCache !== undefined) return coverageCache;
  const dir = subsetDir();
  const mf = fontManifest();
  if (!dir || !mf) { coverageCache = null; return null; }
  try {
    coverageCache = new Set(fs.readFileSync(path.join(dir, mf.charset.file), 'utf-8'));
  } catch {
    coverageCache = null;
  }
  return coverageCache;
}

/** 主题实际会用到的族：少嵌一个字面就是几百 KB 和几十毫秒 */
function usedFamilies(token: DesignToken): Set<string> {
  const fam = new Set<string>();
  const push = (s?: string) => { if (s) fam.add(s.replace(/^["']|["']$/g, '').trim()); };
  push(token.type.family);
  push(token.type.sansFamily || DEFAULT_SANS);
  fam.add(MONO_ALIAS);
  return fam;
}

export function facesFor(token: DesignToken): SubsetFace[] {
  const mf = fontManifest();
  if (!mf) return [];
  const fam = usedFamilies(token);
  return mf.faces.filter((f) => fam.has(f.family));
}

function faceCSS(face: SubsetFace, href: string): string {
  return `@font-face{font-family:"${face.family}";src:url(${href}) format("woff2");`
    + `font-weight:${face.weight};font-style:${face.style};font-display:block;}`;
}

/**
 * 生成注入 <style> 的 @font-face 片段。
 *
 * embed=false（图片/PDF 平台）：指向假域名，由 renderer 的 route 供字节。
 * embed=true（html 平台）：base64 真内嵌，文件离开本机仍有字形。
 */
export function subsetFontFaceCSS(token: DesignToken, opts: { embed?: boolean } = {}): string {
  const faces = facesFor(token);
  if (!faces.length) return '';
  const dir = subsetDir();
  const parts = faces.map((f) => {
    if (opts.embed) {
      const p = path.join(dir!, f.file);
      const b64 = fs.readFileSync(p).toString('base64');
      return faceCSS(f, `data:font/woff2;base64,${b64}`);
    }
    return faceCSS(f, `${FONT_URL_BASE}${f.file}`);
  });
  return parts.join('\n');
}

/** 把 route 版 CSS 就地换成 base64 版（html 平台用；不重复读盘逻辑） */
export function embedFontFaceCSS(css: string): string {
  const dir = subsetDir();
  const mf = fontManifest();
  if (!dir || !mf || !css) return css;
  return css.replace(new RegExp(`${FONT_URL_BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\w.-]+\\.woff2)`, 'g'), (_, name: string) => {
    const face = mf.faces.find((f) => f.file === name);
    if (!face) return `${FONT_URL_BASE}${name}`;
    return `data:font/woff2;base64,${fs.readFileSync(path.join(dir, name)).toString('base64')}`;
  });
}

// ===== 缺字检测（坑 22-h）：7000 字覆盖 GB2312，但人名/古字仍会缺 =====

const TAG = /<[^>]+>/g;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function plain(s: string): string {
  return s
    .replace(TAG, '')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, e: string) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      return ENTITIES[e] ?? m;
    });
}

/**
 * 从 IR 收集「会出现在画面上的字」及其出现次数，而不是从 md 原文收集。
 * 原文里有 ** ` > | 这些语法符号，它们根本不渲染；而代码块里的符号必须保留字形。
 */
export function collectCharCounts(blocks: Block[], token?: DesignToken): Map<string, number> {
  const out = new Map<string, number>();
  // raw=true：代码块按原文收集，既不剥标签也不解实体 ——
  // `a < b && c > d` 里的 < > & 是要画出来的字符，剥掉就等于它们没有字形
  const add = (s: string, raw = false) => {
    for (const ch of raw ? s : plain(s)) {
      if (ch === '\n' || ch === '\t') continue;
      if (ch === '　') { out.set(ch, (out.get(ch) || 0) + 1); continue; }
      if (ch.trim() === '') { if (raw) out.set(ch, (out.get(ch) || 0) + 1); continue; }
      out.set(ch, (out.get(ch) || 0) + 1);
    }
  };
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.type === 'code' || b.type === 'chart') {
        // 代码块不剥标签：里面的 < > & 是原文，也要有字形
        add(b.text || '', true);
        continue;
      }
      add(b.text || '');
      for (const it of b.items || []) add(it);
      for (const it of b.listTree || []) add(it.text);
      if (b.table) {
        for (const c of b.table.head) add(c);
        for (const r of b.table.rows) for (const c of r) add(c);
      }
      if (b.directive) {
        add(b.directive.value);
        add(b.directive.label);
        add(b.directive.note);
        for (const it of b.directive.items) add(it);
      }
      if (b.image) add(b.image.alt);
      if (b.children) walk(b.children);   // §23 引用内子块
    }
  };
  walk(blocks);
  // 页眉页脚与页码也在画面上：「TF·01」「1 / 22」里的数字缺字形就是豆腐块
  if (token) {
    add(token.chrome.brand);
    add(token.chrome.footer);
    add('0123456789/·TF ');
  }
  return out;
}

export function collectChars(blocks: Block[], token?: DesignToken): Set<string> {
  return new Set(collectCharCounts(blocks, token).keys());
}

export interface MissingChars {
  chars: string[];   // 缺字，按出现次数降序
  total: number;     // 缺字出现次数合计
  count: number;     // 不同字符数
}

/** 子集没覆盖到的字符。没有子集时返回空（那属于「字体没装」，另有告警） */
export function missingChars(blocks: Block[], token?: DesignToken): MissingChars {
  const cov = subsetCoverage();
  if (!cov) return { chars: [], total: 0, count: 0 };
  const miss = new Map<string, number>();
  for (const [ch, n] of collectCharCounts(blocks, token)) if (!cov.has(ch)) miss.set(ch, n);
  const entries = [...miss.entries()].sort((a, b) => b[1] - a[1] || a[0].codePointAt(0)! - b[0].codePointAt(0)!);
  return {
    chars: entries.map((e) => e[0]),
    total: entries.reduce((s, e) => s + e[1], 0),
    count: entries.length,
  };
}
