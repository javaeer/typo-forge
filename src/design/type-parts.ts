// 生成物「各部分字号」单一真源（v2.5.0 覆盖）
// 默认表由 token.type.scale 原公式派生（无覆盖时逐项与原实现一致 → 默认路径逐字节不变）；
// token.type.sizes 中的显式 px 覆盖最后生效，优先级高于 --font-scale 全局倍率。
// layout.ts（估算）与 renderer/html.ts（实绘）共用 typeSizes()，天然同源、分页自动重算。
import { DesignToken } from '../types';

export interface FontSizePart {
  key: string;
  label: string;
  group: string;
}

/** 生成物全部可独立控制的字号部件（按视觉分组，Studio 参数台按 group 展示） */
export const FONT_SIZE_PARTS: FontSizePart[] = [
  { key: 'coverTitle',   label: '封面标题',   group: '标题' },
  { key: 'coverNumber',  label: '封面编号',   group: '标题' },
  { key: 'h1',           label: '一级标题',   group: '标题' },
  { key: 'h2',           label: '二级标题',   group: '标题' },
  { key: 'kicker',       label: '封面标识',   group: '标题' },
  { key: 'body',         label: '正文',       group: '正文' },
  { key: 'quote',        label: '引用',       group: '正文' },
  { key: 'inlineCode',   label: '行内代码',   group: '正文' },
  { key: 'nestedList',   label: '嵌套列表',   group: '正文' },
  { key: 'callout',      label: '提示块',     group: '正文' },
  { key: 'code',         label: '代码块',     group: '正文' },
  { key: 'caption',      label: '图片题注',   group: '辅助' },
  { key: 'chrome',       label: '页眉页脚',   group: '辅助' },
  { key: 'nav',          label: '章节导航',   group: '辅助' },
  { key: 'badge',        label: '徽标',       group: '辅助' },
  { key: 'footnote',     label: '脚注正文',   group: '辅助' },
  { key: 'footnoteTitle',label: '脚注标题',   group: '辅助' },
  { key: 'table',        label: '表格正文',   group: '表格' },
  { key: 'tableHead',    label: '表格表头',   group: '表格' },
  { key: 'statNum',      label: '大数字',     group: '指令块' },
  { key: 'statUnit',     label: '大数字单位', group: '指令块' },
  { key: 'statLabel',    label: '大数字标签', group: '指令块' },
  { key: 'statNote',     label: '大数字备注', group: '指令块' },
  { key: 'quoteHero',    label: '金句正文',   group: '指令块' },
  { key: 'quoteCite',    label: '金句署名',   group: '指令块' },
  { key: 'stepsTitle',   label: '步骤标题',   group: '指令块' },
  { key: 'stepsBody',    label: '步骤正文',   group: '指令块' },
  { key: 'stepsMarker',  label: '步骤序号',   group: '指令块' },
  { key: 'defTerm',      label: '定义术语',   group: '定义列表' },
  { key: 'defBody',      label: '定义释义',   group: '定义列表' },
];

export const FONT_SIZE_KEYS = FONT_SIZE_PARTS.map((p) => p.key);
export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 200;

export type Sizes = Record<string, number>;
/** C2：### 及以下小标题的派生字号（CSS 派生，不新增 FONT_SIZE_PARTS 键，守住 30 部件契约） */
export function subsectionSize(token: DesignToken): number {
  return Math.round(typeSizes(token).h2 * 0.78);
}

/** 按 token.type.scale 原公式派生全部部件的默认字号 */
export function defaultSizes(token: DesignToken): Record<string, number> {
  const [small, , body, heading, coverTitle, title] = token.type.scale;
  return {
    coverTitle, coverNumber: title, h1: title, h2: heading, kicker: body,
    body, quote: Math.round(body + 2), inlineCode: Math.round(body - 3),
    nestedList: body * 0.94, callout: body, code: small,
    caption: small, chrome: small, nav: small, badge: small,
    footnote: small, footnoteTitle: Math.round(heading * 0.62),
    table: Math.round(body * 0.86), tableHead: Math.round(small * 1.05),
    statNum: Math.round(title * 1.35), statUnit: Math.round(title * 0.55),
    statLabel: body, statNote: small,
    quoteHero: Math.round(body * 1.55), quoteCite: body,
    stepsTitle: Math.round(body * 0.8), stepsBody: body, stepsMarker: small,
    defTerm: body, defBody: Math.round(body * 0.94),
  };
}

/** 估算与实绘的唯一字号真源：默认逐项等价原公式，sizes 覆盖最后生效 */
export function typeSizes(token: DesignToken): Record<string, number> {
  const d = defaultSizes(token);
  const ov = token.type.sizes;
  if (!ov) return d;
  for (const k of FONT_SIZE_KEYS) {
    const v = ov[k];
    if (typeof v === 'number' && Number.isFinite(v)) d[k] = Math.round(v);
  }
  return d;
}

/** 解析 CLI `--font-size key=px`（可重复 / 逗号分隔），返回覆盖表；非法即抛中文错 */
export function parseFontSizeArgs(values: string[]): Sizes | undefined {
  if (!values.length) return undefined;
  const out: Sizes = {};
  for (const raw of values) {
    for (const item of raw.split(',')) {
      const s = item.trim();
      if (!s) continue;
      const m = /^([a-zA-Z][a-zA-Z0-9]*)\s*=\s*(\d+(?:\.\d+)?)$/.exec(s);
      if (!m) throw new Error(`--font-size 格式应为 部件=像素（如 body=36），收到：${s}`);
      const [, key, pxStr] = m;
      if (!FONT_SIZE_KEYS.includes(key)) {
        throw new Error(`--font-size 未知部件：${key}（可选 ${FONT_SIZE_KEYS.join(' / ')}）`);
      }
      const px = Number(pxStr);
      if (px < FONT_SIZE_MIN || px > FONT_SIZE_MAX) {
        throw new Error(`--font-size ${key} 须在 ${FONT_SIZE_MIN}..${FONT_SIZE_MAX}px 之间（收到 ${px}）`);
      }
      out[key] = Math.round(px);
    }
  }
  return Object.keys(out).length ? out : undefined;
}
