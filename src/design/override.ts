// 命令行覆盖层：把「必须改主题 JSON」变成「命令行直接控」
// 画幅 / 纸张 / 配色 / 字体 / 四个维度全部可运行时覆盖
import { DesignToken, Paper } from '../types';
import { parsePaper, describePaper } from './paper';
import { fontFaceFromFiles, findFontFiles, listHostFonts } from './fonts';
import { hexToOklch, derivePalette, isHex } from './color';

export interface ApplyOptions {
  ratio?: string;
  size?: string;
  paper?: string;
  accent?: string;
  bg?: string;
  fg?: string;
  muted?: string;
  surface?: string;
  border?: string;
  font?: string;
  fontFamily?: string;
  fontFiles?: string[];
  mono?: string;
}

// 画幅比例表（宽:高）。a4 = 210:297
const RATIOS: Record<string, [number, number]> = {
  '3:4': [3, 4], '4:3': [4, 3], '1:1': [1, 1],
  '9:16': [9, 16], '16:9': [16, 9], '2:3': [2, 3], '3:2': [3, 2],
  '4:5': [4, 5], '5:4': [5, 4], '21:9': [21, 9],
  a4: [210, 297], a4l: [297, 210],
  portrait: [3, 4], landscape: [4, 3], square: [1, 1],
};

export function resolveCanvas(ratio?: string, size?: string): { width: number; height: number; label: string } | undefined {
  if (size) {
    const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
    if (!m) throw new Error(`--size 格式应为 宽x高（如 1080x1440），收到：${size}`);
    return { width: Number(m[1]), height: Number(m[2]), label: `${m[1]}x${m[2]}` };
  }
  if (!ratio) return undefined;
  const key = ratio.trim().toLowerCase();
  const r = RATIOS[key];
  if (!r) throw new Error(`未知比例：${ratio}（可选 ${Object.keys(RATIOS).join(' / ')}）`);
  const width = 1080;                                  // 基准宽固定 1080，符合平台习惯
  const height = Math.round((width * r[1]) / r[0]);
  return { width, height, label: `${r[0]}:${r[1]} → ${width}x${height}` };
}

/**
 * 应用运行时覆盖，返回新 token 与人类可读的说明
 * 纯函数式：不改入参，全部产生新对象，避免跨次渲染污染
 */
export function applyOverrides(base: DesignToken, o: ApplyOptions): { token: DesignToken; notes: string[] } {
  const notes: string[] = [];
  const token: DesignToken = {
    ...base,
    color: { ...base.color },
    type: { ...base.type, scale: [...base.type.scale] },
    space: { ...base.space },
    canvas: { ...base.canvas },
    chrome: { ...base.chrome },
  };

  // ① 画幅
  const cv = resolveCanvas(o.ratio, o.size);
  if (cv) {
    token.canvas = { width: cv.width, height: cv.height };
    notes.push(`画幅：${cv.label}`);
    // 视觉留白与字号随画布面积温和缩放（3:4 默认画幅下倍率为 1，零影响）
    const areaRatio = (cv.width * cv.height) / (1080 * 1440);
    const k = Math.min(1.25, Math.max(0.8, Math.sqrt(areaRatio)));
    if (Math.abs(k - 1) > 0.001) {
      token.space.cardPadding = Math.round(token.space.cardPadding * k);
      token.type.scale = token.type.scale.map((n) => Math.round(n * k));
      notes.push(`内容缩放：×${k.toFixed(2)}（画布面积比）`);
    }
  }

  // ② 纸张
  if (o.paper) {
    const p: Paper | undefined = parsePaper(o.paper, token);
    token.paper = p;
    notes.push(`纸张：${describePaper(p)}`);
  }

  // ③ 配色
  let paletteDirty = false;
  if (o.accent) {
    if (!isHex(o.accent)) throw new Error(`--accent 需要 #RRGGBB，收到：${o.accent}`);
    token.color.accent = o.accent;
    paletteDirty = true;
    notes.push(`强调色：${o.accent}`);
  }
  for (const key of ['bg', 'fg', 'muted', 'surface', 'border'] as const) {
    const v = o[key];
    if (v) {
      if (!isHex(v)) throw new Error(`--${key} 需要 #RRGGBB，收到：${v}`);
      token.color[key] = v;
      notes.push(`${key}：${v}`);
    }
  }
  // 图表色板与正文同源：改了强调色就重算，避免「图表还是旧配色」的割裂
  if (paletteDirty) {
    token.color.palette = derivePalette(hexToOklch(o.accent as string)[2], 8);
  }

  // ④ 字体
  if (o.fontFiles && o.fontFiles.length) {
    const r = fontFaceFromFiles(o.fontFiles, o.fontFamily);
    token.fontFace = r.css;
    token.type.family = r.family;
    token.type.sansFamily = o.fontFamily || r.family;
    notes.push(`字体：内嵌 ${o.fontFiles.length} 个文件 → "${r.family}"`);
  } else if (o.font) {
    // 先尝试在宿主机上找到同名字体文件并内嵌（跨机确定性最强）
    const files = findFontFiles(o.font, listHostFonts());
    if (files.length) {
      const r = fontFaceFromFiles(files, o.font);
      token.fontFace = r.css;
      notes.push(`字体："${o.font}"，宿主机内嵌 ${files.length} 个文件`);
    } else {
      notes.push(`字体："${o.font}"（宿主机未找到字体文件，依赖系统已安装该族）`);
    }
    token.type.family = o.font;
    token.type.sansFamily = o.font;
  }
  if (o.mono) {
    token.type.monoFamily = o.mono;
    notes.push(`等宽字体：${o.mono}`);
  }

  return { token, notes };
}
