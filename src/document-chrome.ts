// 文档 frontmatter → 版式文案的确定性绑定（v2.4.0 B2）
// 绑定优先级：CLI/Studio 显式覆盖 > 文档 frontmatter > 主题默认。
// 实现要点：调用方先 applyOverrides（显式覆盖），再调用本函数；
// 本函数只填仍为 undefined 的槽位，并统一展开模板变量。
// 无 frontmatter 时原样返回 token（同一引用），默认路径逐字节不变。
import { ContentIR, DesignToken, Diagnostic } from './types';
import { chromeContext, renderChromeTemplate } from './template';
import { ApplyOptions } from './design/override';

export interface DocumentChromeResult {
  token: DesignToken;
  diagnostics: Diagnostic[];
  bindings: Record<string, string>;
}

export function applyDocumentChrome(base: DesignToken, ir: ContentIR, overrides?: ApplyOptions): DocumentChromeResult {
  const fm = ir.meta.frontmatter;
  if (!fm || !Object.keys(fm).length) return { token: base, diagnostics: [], bindings: {} };

  const ctx = chromeContext(fm, ir.meta.title);
  const chrome = { ...base.chrome };
  const bindings: Record<string, string> = {};
  const diagnostics: Diagnostic[] = [];

  // 显式覆盖的判据：applyOverrides 在 token 上留下的不可枚举标记，或调用方显式传入的 overrides。
  // 不能看 token.chrome[slot] !== undefined —— 主题的 brand/footer 本来就有默认值，
  // 若据此判断，frontmatter 将永远无法驱动页眉。'' 表示显式移除，同样不被覆盖。
  const marks = (base as unknown as { __tfExplicitChrome?: Record<string, boolean> }).__tfExplicitChrome || {};
  const isExplicit = (slot: keyof DesignToken['chrome']) => {
    if (marks[slot]) return true;
    if (!overrides) return false;
    const key = slot === 'brand' ? 'header' : slot;
    return (overrides as Record<string, unknown>)[key] !== undefined;
  };

  // 默认绑定：只填既非显式覆盖、又无 frontmatter 专属值的槽位；'' 表示显式移除，同样不被覆盖。
  const bind = (slot: 'brand' | 'footer' | 'coverKicker' | 'prev' | 'next', value: string | undefined, from: string) => {
    if (value === undefined || isExplicit(slot)) return;
    chrome[slot] = value;
    bindings[slot] = from;
  };
  if (fm.badge !== undefined) bind('coverKicker', fm.badge, 'badge');
  const headerParts = [fm.series, fm.chapter, fm.season].filter(Boolean);
  if (headerParts.length) bind('brand', headerParts.join(' · '), 'series/chapter/season');
  // v2.4.2：页脚左侧文案也可由 frontmatter.footer 驱动（与显式 --footer 同一优先级规则）
  bind('footer', fm.footer, 'footer');
  bind('prev', fm.prev, 'prev');
  bind('next', fm.next, 'next');

  // 模板展开：pageNumber/pageCode 保留 {n}/{total} 给 buildHTML 逐页替换
  const expand = (slot: keyof DesignToken['chrome'], allowPageVars = false) => {
    const v = chrome[slot];
    if (v === undefined || v === '') return;
    const r = renderChromeTemplate(v, ctx, { allowPageVars });
    chrome[slot] = r.text;
    for (const key of r.undefinedKeys) {
      diagnostics.push({
        rule: 'FM-003', severity: 'warning', line: 0,
        message: `文案「${slot}」使用了未定义的模板占位符 {${key}}`,
        suggestion: `在 frontmatter 里补 ${key}: …，或删除 {${key}}`,
        blocksExport: false,
      });
    }
  };
  for (const slot of ['brand', 'footer', 'coverKicker', 'badge', 'prev', 'next'] as const) expand(slot);
  expand('pageNumber', true);
  expand('pageCode', true);

  return { token: { ...base, chrome }, diagnostics, bindings };
}
