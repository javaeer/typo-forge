// 编译流水线编排：源文件 → IR → 标注 → 计划 → 平台分发 → 产物
import * as fs from 'fs';
import * as path from 'path';
import { ContentIR, DesignToken, LayoutPlan, RenderManifest } from './types';
import { parseMarkdown } from './parser';
import { annotateAll } from './annotator';
import { buildPlan } from './layout';
import { wideTableDiagnosis } from './layout';
import { dispatch, buildManifest, Platform } from './adapters';
import { loadPlugins } from './plugin';
import { loadBrand, applyBrand } from './ecosystem';
import { resolveAsset, searchedHint, builtinAssetDirs } from './paths';
import { registerAllPlatforms } from './platforms';
import { applyOverrides, ApplyOptions } from './design/override';
import { applyDocumentChrome } from './document-chrome';
import { subsetFontFaceCSS, missingChars } from './design/subsets';
import { inlineImage, assertLocalImage, isInsideRoots, realOrResolved } from './assets';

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

export function loadTheme(idOrPath: string, brand?: string, opts?: { restrictToAssetDirs?: boolean }): DesignToken {
  if (idOrPath.startsWith('generated/')) {
    throw new Error(`量产主题库存已移除：${idOrPath}\n`
      + `  改用一行配方按需派生：typoforge theme factory --hue 210 --archetype swiss --density relaxed\n`
      + `  或用设计模板 + 参数覆盖：--theme editorial --archetype swiss --density relaxed`);
  }
  let file: string | undefined;
  if (opts?.restrictToAssetDirs) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(idOrPath)) {
      throw new Error(`主题名称不合法：${idOrPath}（只允许内置或 themes/ 目录下的主题 id）`);
    }
    file = resolveAsset('themes', `${idOrPath}.json`);
  } else {
    const direct = path.resolve(idOrPath);
    // 主题可能来自三处：显式路径 / 用户项目里的 themes/ / 包内置 themes/
    // 全局安装后 cwd 是用户目录，内置主题只能在包根下找到（见 paths.ts）
    file = fs.existsSync(direct) && fs.statSync(direct).isFile()
      ? direct
      : resolveAsset('themes', `${idOrPath}.json`);
  }
  if (!file) {
    throw new Error(`找不到主题：${idOrPath}\n${searchedHint('themes', `${idOrPath}.json`)}`);
  }
  const token = JSON.parse(fs.readFileSync(file, 'utf-8')) as DesignToken;
  const branded = brand ? applyBrand(token, loadBrand(brand)) : token;
  // 字体在这里挂上：所有渲染路径（CLI / Studio / MCP）都要经过 loadTheme，
  // 挂在这一处就不存在「某条路径忘了带字体」的裂缝（施工图 §22.1 的插槽）
  return withSubsetFonts(branded);
}

/**
 * 把预生成子集的 @font-face 挂进 token。
 *
 * 只挂 token.fontFace 一个字段就够 —— buildHTML 会原样注入 <style>，
 * 渲染器一行不用改（施工图 §22.1）。route 版指向假域名，字节由 renderer 喂。
 * 没有子集时不挂、也不报错，但调用方必须告警（doctor / check / render 各有一处）。
 */
export function withSubsetFonts(token: DesignToken): DesignToken {
  const css = subsetFontFaceCSS(token);
  if (!css) return token;
  return { ...token, fontFace: token.fontFace ? `${token.fontFace}\n${css}` : css };
}

/**
 * 图片资产内联：把 IR 里 image 块的 src 读成 data URI + 真实像素尺寸。
 * 只吃本地文件 —— 远端图会让同一份源在任何时刻产出不同字节。
 * 查找基准：额外根（Studio 工作根）→ 源文件所在目录 → 当前工作目录（先源、后 cwd，避免同名文件抢跑）
 *
 * extraBases 为什么必须有：Studio 的工作根是 setStudioRoot() 在运行期切过去的，
 * 不等于 process.cwd()。桌面版里 cwd 是安装目录，上传的图和 Markdown 都在文稿目录，
 * 少了这条基准，「上传图片 → 写进 MD → 出图」在桌面版上是 100% 失败。
 */
export interface ImageResolveOptions {
  source?: string;
  baseDir?: string;
  extraBases?: string[];
}

/**
 * 图片查找上下文：把「基准目录 / 白名单 / 越界判定」收敛成一处。
 * resolveImages（编译期内联）与 Studio 的 /api/asset（表单缩略图）共用同一套规则，
 * 否则「预览能用、表单缩略图 404」这种裂缝迟早出现。
 */
function imageLookup(opts: ImageResolveOptions): (src: string) => string {
  // S3：调用方传了 roots（Studio）即为强制约束 —— 所有候选（绝对路径 / ../ 相对）都必须落在
  // 某个 root 的 realpath 前缀内，否则直接拒绝。CLI 不传 roots，保留任意本机路径能力。
  const extraBases = opts.extraBases || [];
  const roots = extraBases.map((d) => path.resolve(d));
  const restricted = roots.length > 0;
  const bases: string[] = [];
  for (const d of extraBases) {
    const abs = path.resolve(d);
    if (!bases.includes(abs)) bases.push(abs);
  }
  if (opts.baseDir) bases.push(path.resolve(opts.baseDir));  // CLI 显式给的源文件目录（最优先）
  if (opts.source && opts.source !== 'input.md') {
    const abs = path.resolve(opts.source);
    if (fs.existsSync(abs)) bases.push(path.dirname(abs));
  }
  const cwd = process.cwd();
  if (!bases.includes(cwd)) bases.push(cwd);                 // 兜底：cwd

  // 第二轮的兜底目录：浏览器里「打开 MD」只有文件名，没有原目录（File.path 已废弃），
  // 相对图片无从解析，按项目常见布局再找一轮，让 examples/all.md 这类样稿仍能预览。
  // 桌面版不一样：preload 把真实路径带进来了，sourceOf 会给出真正的 baseDir，
  // 根本走不到这层兜底。
  const fallback = [path.join(cwd, 'examples'), path.join(cwd, 'examples', 'assets'), path.join(cwd, 'assets')]
    .filter((d, i, a) => a.indexOf(d) === i && !bases.includes(d));

  // v3.0 内置只读兜底：模板/示例正文里的 `./assets/x.svg` 跟着包分发（app.asar / node_modules），
  // 不在用户工作根里。它们排在所有用户基准之后 —— 用户同名文件永远优先；同时作为只读根
  // 加入越界白名单，否则 Studio 会把它当成「工作根之外」直接拒绝。
  const builtin = builtinAssetDirs().filter((d) => !bases.includes(d));
  const readOnlyRoots = restricted ? builtin : [];
  const allowed = [...roots, ...readOnlyRoots];

  return (src: string): string => {
    assertLocalImage(src);
    // 路径可能来自 URL 编码（如 %E4%B8%AD%E6%96%87、%20）或 Windows 反斜杠；
    // 先按原文找，未命中再解码并统一分隔符，非法编码按原文处理（不静默吞）。
    let decoded = src;
    try { decoded = decodeURIComponent(src); } catch { /* 静默：非法的 % 序列保留原文，避免误伤字面量 */ }
    decoded = decoded.replace(/\\/g, '/');
    assertLocalImage(decoded);
    const variants = [src, decoded].filter((s, i, a) => a.indexOf(s) === i);
    const candidate = variants.some((s) => path.isAbsolute(s))
      ? variants.filter((s) => path.isAbsolute(s))
      : variants.flatMap((s) => [...bases, ...fallback, ...builtin].map((d) => path.resolve(d, s)));
    // 显式绝对路径或含 .. 段 = 有穿越意图：哪怕目标不存在也按「越界」拒绝（不泄露存在性），
    // 普通相对路径找不到只报「找不到图片」—— 旧版把每个越界候选都算越界，正常缺图会被误报成越界。
    const escaping = variants.some((v) => path.isAbsolute(v) || /(^|[\\/])\.\.([\\/]|$)/.test(v));
    let hit: string | undefined;
    let sawOutside = false;
    for (const f of candidate) {
      const exists = fs.existsSync(f) && fs.statSync(f).isFile();
      if (!exists) {
        if (escaping && restricted) sawOutside = true;
        continue;
      }
      if (restricted && !isInsideRoots(f, allowed)) { sawOutside = true; continue; }
      hit = f;
      break;
    }
    if (!hit) {
      if (sawOutside) {
        throw new Error(`图片路径越界：${src}\n  只允许工作目录、Markdown 所在目录或内置资源目录内的图片`);
      }
      throw new Error(
        `找不到图片：${src}\n` +
        `  查找过：${candidate.join(' / ')}\n` +
        `  图片需与 Markdown 同目录，或写绝对路径；` +
        `浏览器版的文件选择器拿不到原目录 —— 请用桌面版打开 MD，或改用 CLI 渲染（pnpm render <file>）`
      );
    }
    if (restricted && !isInsideRoots(realOrResolved(hit), allowed)) {
      throw new Error(`图片路径越界：${src}\n  只允许工作目录、Markdown 所在目录或内置资源目录内的图片`);
    }
    return hit;
  };
}

/** 解析一张图片的真实路径（不内联）；找不到/越界一律抛中文错误 */
export function resolveImageFile(src: string, opts: ImageResolveOptions = {}): string {
  return imageLookup(opts)(src);
}

export function resolveImages(blocks: ContentIR['blocks'], source?: string, baseDir?: string, extraBases: string[] = []): void {
  const resolveFile = imageLookup({ source, baseDir, extraBases });
  const resolveSrc = (src: string) => inlineImage(resolveFile(src));

  const unescapeAttr = (s: string) =>
    s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  // C17：行内图 data-src 只是编译期占位 —— 这里按同一套解析/越界/存在性校验换成 data URI，
  // 否则 `![图](x.svg)` 会带着原始相对路径导出成破图（v2.4.2 实测）。
  const inlineText = (text: string): string => {
    if (!text || text.indexOf('inline-img') < 0) return text;
    return text.replace(/<img\b[^>]*>/g, (tag) => {
      const m = /\bdata-src="([^"]*)"/.exec(tag);
      if (!m) return tag;
      const inl = resolveSrc(unescapeAttr(m[1]));
      // 替换 src 后剥离编译期占位属性 data-src，避免导出 HTML 泄露本地相对路径/文件名
      return tag.replace(/(?<![-\w])src="[^"]*"/, `src="${inl.uri}"`)
        .replace(/\s+data-src="[^"]*"/, '');
    });
  };

  const walk = (bs: ContentIR['blocks']): void => {
    for (const b of bs) {
      // A2：代码块 / 图表围栏里的示例 HTML（如 <img class="inline-img" data-src="...">）
      // 只是文本，不能当真实图片去解析 —— 否则一段语法示例就能让整篇编译失败或篡改代码原文。
      if (b.type === 'code' || b.type === 'chart') {
        if (b.children?.length) walk(b.children);
        continue;
      }
      if (b.type === 'image' && b.image) {
        const inl = resolveSrc(b.image.src);
        b.image = { ...b.image, uri: inl.uri, width: inl.width, height: inl.height };
      }
      if (b.text) b.text = inlineText(b.text);
      if (b.items) b.items = b.items.map(inlineText);
      if (b.listTree) for (const it of b.listTree) it.text = inlineText(it.text);
      if (b.directive) {
        const d = b.directive;
        d.label = inlineText(d.label);
        d.value = inlineText(d.value);
        d.note = inlineText(d.note);
        d.items = d.items.map(inlineText);
      }
      if (b.table) {
        b.table.head = b.table.head.map(inlineText);
        b.table.rows = b.table.rows.map((r) => r.map(inlineText));
      }
      if (b.defList) {
        b.defList = b.defList.map((x) => ({ term: inlineText(x.term), def: inlineText(x.def) }));
      }
      if (b.footnotes) b.footnotes = b.footnotes.map((n) => ({ ...n, text: inlineText(n.text) }));
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
}

export function compileToPlan(
  md: string,
  token: DesignToken,
  source?: string,
  opts?: { plugins?: boolean; pluginAllow?: string[]; pluginDeny?: string[]; baseDir?: string; roots?: string[]; overrides?: ApplyOptions }
): { ir: ContentIR; plan: LayoutPlan; token: DesignToken; bindings: Record<string, string> } {
  // 插件（默认关闭，显式开启才加载，保证默认路径的确定性）；S5 支持按名单过滤
  const plugins = opts?.plugins ? loadPlugins({ allow: opts.pluginAllow, deny: opts.pluginDeny }) : [];
  if (plugins.length) console.log(`  插件：已加载 ${plugins.length} 个 [${plugins.map((p) => p.name).join(', ')}]`);

  const ir = parseMarkdown(md, source);
  resolveImages(ir.blocks, source, opts?.baseDir, opts?.roots);
  // frontmatter 绑定在显式覆盖之后：显式 > frontmatter > 主题默认。
  // 无 frontmatter 时 applyDocumentChrome 原样返回 token，默认路径逐字节不变。
  const { token: docToken, diagnostics, bindings } = applyDocumentChrome(token, ir, opts?.overrides);
  const mergedIR: ContentIR = diagnostics.length
    ? { ...ir, diagnostics: [...(ir.diagnostics || []), ...diagnostics] }
    : ir;
  const blocks = annotateAll(mergedIR.blocks, plugins);
  const plan = buildPlan(blocks, docToken, plugins);
  return { ir: { ...mergedIR, blocks }, plan, token: docToken, bindings };
}

export async function compileAndRender(
  md: string,
  opts: {
    theme: string; platform: string; outDir: string; source?: string; brand?: string; plugins?: boolean; pluginAllow?: string[]; pluginDeny?: string[];
    baseDir?: string; roots?: string[];
    onStage?: (stage: string, detail: string) => void;
  } & ApplyOptions
): Promise<RenderManifest> {
  const stage = opts.onStage || (() => {});
  stage('检查环境', `主题 ${opts.theme} · 平台 ${opts.platform}`);
  const token = resolveToken(opts);
  stage('编译', '解析 Markdown 与图片资源');
  const { ir, plan, token: docToken } = compileToPlan(md, token, opts.source, { plugins: opts.plugins, pluginAllow: opts.pluginAllow, pluginDeny: opts.pluginDeny, baseDir: opts.baseDir, roots: opts.roots, overrides: opts });
  // C16：未闭合代码块等解析期警告必须可见（check 列诊断，render 不静默）
  for (const d of ir.diagnostics || []) {
    if (d.rule === 'MD-001') console.warn(`  ⚠ 第 ${(d.line ?? 0) + 1} 行：${d.message}`);
  }
  console.log(`  解析：${ir.blocks.length} 个块 / 主题 ${token.name} / 平台 ${opts.platform}`);
  console.log(`  分页：${plan.pages.length} 页，约束 [${plan.constraints.join(', ')}]`);
  stage('分页', `${plan.pages.length} 页 · ${ir.blocks.length} 块`);

  const result = await dispatch(opts.platform as Platform, ir, plan, docToken, opts.outDir, stage);
  stage('生成产物', `${result.outputs.length} 个文件`);
  // A3-2：宽表降级策略写入 manifest（default 路径无宽表时为空，note 里不多一个字）
  // C12：用应用完 frontmatter/覆盖后的 docToken，诊断与实绘同源
  const wideTables = ir.blocks.filter((b) => b.type === 'table' && b.table)
    .map((b) => wideTableDiagnosis(b.table!, docToken)).filter((d) => d.tooWide);
  const detail: Record<string, unknown> = { ...(result.detail || {}) };
  if (wideTables.length) detail.wideTableDegradation = wideTables;
  const manifest = buildManifest(
    { theme: opts.theme, platform: opts.platform, source: opts.source },
    result.outputs,
    detail
  );
  fs.writeFileSync(path.join(opts.outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
