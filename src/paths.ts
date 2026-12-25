// 资源根解析：区分「用户的东西」和「包内置的东西」
//
// 为什么需要这一层：
//   全局安装后 `npm i -g typoforge`，用户在任意目录运行，process.cwd() 是他的项目目录，
//   而 themes/ brands/ plugins/ 跟着包一起装在 node_modules/typoforge 下面。
//   只用 cwd 去找，结果是「装成功了但一套主题都没有」—— v1.0 实测就到了这个坑里：
//     $ typoforge doctor
//       ✗ 主题  设计模板 0 套，量产 0 套
//     $ typoforge render a.md
//       出错：找不到主题：editorial
//
// 优先级（顺序即语义）：
//   1. 当前工作目录 —— 用户在自己项目里放同名目录，可以覆盖内置主题，这是既有能力
//   2. 包安装根目录 —— 全局安装后唯一定位方式
import * as fs from 'fs';
import * as path from 'path';

/**
 * 包安装根目录：dist/ 的上一级。
 * 源码运行时是仓库根，全局安装后是 node_modules/typoforge。
 */
export function packageRoot(): string {
  return path.resolve(__dirname, '..');
}

/**
 * 资源子目录名：fonts 例外，它跟图片一样收在 assets/ 下（不在包根开一个 fonts/），
 * 这样用户想换成自己的字体，只覆盖 assets/fonts/ 一处即可。
 */
const SUBDIR: Record<string, string> = {
  themes: 'themes',
  brands: 'brands',
  plugins: 'plugins',
  templates: 'templates',
  fonts: path.join('assets', 'fonts'),
};

export type AssetKind = 'themes' | 'brands' | 'plugins' | 'templates' | 'fonts';

/**
 * 某类资源的候选目录，按优先级排列，已过滤掉不存在的。
 * 调用方要按顺序遍历，先命中的优先。
 */
export function assetDirs(kind: AssetKind): string[] {
  const sub = SUBDIR[kind] || kind;
  const cwd = path.resolve(process.cwd(), sub);
  const builtin = path.resolve(packageRoot(), sub);
  const out: string[] = [];
  if (fs.existsSync(cwd)) out.push(cwd);
  if (builtin !== cwd && fs.existsSync(builtin)) out.push(builtin);
  return out;
}

/** 在候选目录里找第一个存在的文件；都没有返回 undefined */
export function resolveAsset(kind: AssetKind, rel: string): string | undefined {
  for (const d of assetDirs(kind)) {
    const p = path.join(d, rel);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return undefined;
}

/** 找资源时到底看过哪些地方 —— 报错时列出，省得用户瞎猜 */
export function searchedHint(kind: AssetKind, rel: string): string {
  const dirs = assetDirs(kind);
  const list = dirs.length ? dirs.map((d) => path.join(d, rel)) : [path.resolve(process.cwd(), rel), path.resolve(packageRoot(), rel)];
  return `  查找过：${list.join(' / ')}`;
}

/**
 * 包内置的只读静态资源根（v3.0）：
 *   <包根>/templates、<包根>/examples、<包根>/assets（各自带 assets/ 子目录）
 *
 * 为什么需要它：模板与示例正文里的图片写的是相对路径（`./assets/notebook.svg`），
 * 这些图跟着包分发在 app.asar / node_modules 里，不在用户工作根里。
 * Studio 里点开「图文手账」模板时，正文没有关联源文件目录，相对路径只能落到工作根，
 * 结果整页报「找不到图片 / 图片路径越界」—— 包里有图却用不了。
 *
 * 安全边界：这三个目录只作为「只读兜底」加入解析与白名单，用户工作根永远排在前面
 * （同名文件用户优先）；写盘能力完全不受影响（上传仍然只写工作根）。
 */
export function builtinAssetDirs(): string[] {
  const root = packageRoot();
  const out: string[] = [];
  for (const sub of ['templates', 'examples', 'assets']) {
    const abs = path.resolve(root, sub);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory() && !out.includes(abs)) out.push(abs);
  }
  return out;
}
