// 页眉/页脚/封面文案的模板变量展开（纯函数、确定性、零 IO）
// 内建变量：{title} {date}；frontmatter 任意键可作变量（如 {series} {chapter} {season}）。
// 未定义占位符保留原样并回报给调用方产出 FM-003 诊断（不静默吞掉）。
// 无占位符字符串原样返回，保证默认路径逐字节不变。
export interface ChromeTemplateCtx {
  title?: string;
  date?: string;
  [key: string]: string | undefined;
}

const PLACEHOLDER = /\{([A-Za-z_][\w.-]*)\}/g;
const BUILTIN = new Set(['title', 'date', 'n', 'total']);

export function renderChromeTemplate(
  tpl: string,
  ctx: ChromeTemplateCtx,
  opts?: { allowPageVars?: boolean }
): { text: string; undefinedKeys: string[] } {
  if (!tpl || !tpl.includes('{')) return { text: tpl, undefinedKeys: [] };
  const pageVars = opts?.allowPageVars ? new Set(['n', 'total']) : new Set<string>();
  const missing = new Set<string>();
  const text = tpl.replace(PLACEHOLDER, (whole, key: string) => {
    if (pageVars.has(key)) return whole;   // 留给 buildHTML 逐页替换 {n}/{total}
    if (!BUILTIN.has(key) || key === 'title' || key === 'date') {
      const v = ctx[key];
      if (v === undefined || v === '') { missing.add(key); return whole; }
      return v;
    }
    missing.add(key);
    return whole;
  });
  return { text, undefinedKeys: [...missing] };
}

/** 从 frontmatter 构造模板上下文；内建 title 回退到 h1 标题，date 仅取 frontmatter（绝不用当前时间） */
export function chromeContext(frontmatter?: Record<string, string>, fallbackTitle?: string): ChromeTemplateCtx {
  const ctx: ChromeTemplateCtx = { ...(frontmatter || {}) };
  if (ctx.title === undefined && fallbackTitle) ctx.title = fallbackTitle;
  return ctx;
}
