// 参数目录（Catalog）—— CLI 帮助 / Studio 下拉 / 文档共用同一份真相
// 铁律：这里只有「可选项的元数据」，不含任何渲染逻辑；渲染只认 DesignToken。
import { PaperKind, Archetype, Density, Paper } from '../types';

// ===== ① 画幅：比例与纸张开本 =====
export interface RatioPreset {
  id: string;
  label: string;
  w: number;
  h: number;
  group: '竖版' | '横版' | '方形' | '纸张开本' | '超宽';
}

export const RATIO_PRESETS: RatioPreset[] = [
  { id: '3:4', label: '3:4 竖版（小红书默认）', w: 3, h: 4, group: '竖版' },
  { id: '4:5', label: '4:5 竖版（Instagram）', w: 4, h: 5, group: '竖版' },
  { id: '2:3', label: '2:3 竖版（海报）', w: 2, h: 3, group: '竖版' },
  { id: '9:16', label: '9:16 竖屏（Story / 短视频）', w: 9, h: 16, group: '竖版' },
  { id: '1:1', label: '1:1 方形（朋友圈 / 头像图）', w: 1, h: 1, group: '方形' },
  { id: '4:3', label: '4:3 横版（PPT / 课件）', w: 4, h: 3, group: '横版' },
  { id: '3:2', label: '3:2 横版（相机原图）', w: 3, h: 2, group: '横版' },
  { id: '5:4', label: '5:4 横版（画册）', w: 5, h: 4, group: '横版' },
  { id: '16:9', label: '16:9 横屏（投影 / 视频封面）', w: 16, h: 9, group: '横版' },
  { id: '21:9', label: '21:9 超宽（横幅 / 头图）', w: 21, h: 9, group: '超宽' },
  { id: 'a4', label: 'A4 竖（210×297）', w: 210, h: 297, group: '纸张开本' },
  { id: 'a4l', label: 'A4 横（297×210）', w: 297, h: 210, group: '纸张开本' },
  { id: 'a5', label: 'A5 竖（148×210）', w: 148, h: 210, group: '纸张开本' },
  { id: 'b5', label: 'B5 竖（176×250）', w: 176, h: 250, group: '纸张开本' },
];

// 兼容旧 id（--ratio portrait/landscape/square 仍可用）
const RATIO_ALIASES: Record<string, string> = {
  portrait: '3:4', landscape: '4:3', square: '1:1',
};

export function ratioPreset(id: string): RatioPreset | undefined {
  const key = id.trim().toLowerCase();
  return RATIO_PRESETS.find((r) => r.id === key) || RATIO_PRESETS.find((r) => r.id === RATIO_ALIASES[key]);
}

// ===== ② 纸张：8 类的默认参数（Studio 一选即可用，CLI 可再追加 k=v）=====
export interface PaperPreset {
  id: PaperKind;
  label: string;
  hint: string;
  defaults: Omit<Paper, 'kind'>;
}

export const PAPER_PRESETS: PaperPreset[] = [
  { id: 'solid', label: '纯色（无纹理）', hint: '走 color.bg，最干净，零额外字节', defaults: {} },
  { id: 'grid', label: '方格纸', hint: '工程感 / 手账感，适合教程清单', defaults: { size: 40 } },
  { id: 'dots', label: '点阵纸', hint: '最轻的纹理，正文不抢戏', defaults: { size: 28 } },
  { id: 'lines', label: '横线纸', hint: '笔记本气质，angle=90 变竖线', defaults: { size: 36, angle: 0 } },
  { id: 'linen', label: '布纹纸', hint: '纸质书手感，细密经纬', defaults: { size: 8 } },
  { id: 'gradient', label: '渐变', hint: 'angle 控方向，from/to 控两端', defaults: { angle: 135 } },
  { id: 'noise', label: '噪点', hint: '确定性点阵（非 feTurbulence），胶片颗粒', defaults: { size: 48, opacity: 0.5 } },
  { id: 'image', label: '图片背景', hint: '本地图片 base64 内嵌，离线可跑', defaults: { fit: 'cover' } },
];

export function paperPreset(kind: string): PaperPreset | undefined {
  return PAPER_PRESETS.find((p) => p.id === kind);
}

/**
 * 把 kind + 参数拼成 --paper 的规范字符串（Studio 复制命令 / CLI 共用）
 * solid 返回空串（= 不覆盖，保证默认字节不变）
 */
export function formatPaper(kind: string, p: Omit<Paper, 'kind'> = {}): string {
  if (!kind || kind === 'solid' || kind === 'none') return '';
  const preset = paperPreset(kind);
  const merged: Omit<Paper, 'kind'> = { ...(preset?.defaults || {}), ...stripEmpty(p) };
  const bits: string[] = [];
  const push = (k: string, v: unknown) => {
    if (v !== undefined && v !== null && v !== '' && v !== (preset?.defaults as any)?.[k]) bits.push(`${k}=${v}`);
  };
  push('color', merged.color);
  push('size', merged.size);
  push('opacity', merged.opacity);
  push('angle', merged.angle);
  // image 是路径，永远显式带上（否则 image 类型不可用），且排在 fit 之前便于阅读
  if (merged.image) bits.push(`image=${merged.image}`);
  push('fit', merged.fit);
  push('from', merged.from);
  push('to', merged.to);
  push('blend', merged.blend);
  return bits.length ? `${kind}:${bits.join(',')}` : kind;
}

function stripEmpty<T extends object>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out as Partial<T>;
}

// ===== ③ 版式配方：原型与密度（名称给人和下拉看）=====
export const ARCHETYPE_LABELS: Record<Archetype, string> = {
  editorial: 'Editorial · 书刊（粗左线 + 大留白）',
  swiss: 'Swiss · 瑞士栅格（12 栏 + 数字封面）',
  minimal: 'Minimal · 极简（无页眉页脚 + 圆点）',
  bold: 'Bold · 强对比（下划线标题 + 方括号）',
  brutalist: 'Brutalist · 粗野（切角 + 侧栏页码）',
};

export const DENSITY_LABELS: Record<Density, string> = {
  compact: '紧凑（信息密度最大）',
  normal: '标准（默认）',
  relaxed: '舒展',
  spacious: '宽松',
  airy: '疏朗（呼吸感最强）',
};

// ===== ④ 配色槽位：Studio 六个色盘 + CLI 六个参数，一一对应 =====
export const COLOR_SLOTS = [
  { key: 'accent', label: '强调色', hint: '标题线 / 序号 / 图表主色（改它自动重算图表色板）' },
  { key: 'bg', label: '背景', hint: '纸张底色' },
  { key: 'fg', label: '正文', hint: '正文与代码块底色' },
  { key: 'muted', label: '次要', hint: '页眉页脚 / 纹理色' },
  { key: 'surface', label: '卡片面', hint: 'callout 与内联代码底' },
  { key: 'border', label: '描边', hint: '分隔线与卡片边框' },
] as const;

export type ColorSlotKey = (typeof COLOR_SLOTS)[number]['key'];
