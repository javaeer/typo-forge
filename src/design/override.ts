// 命令行覆盖层：把「必须改主题 JSON」变成「命令行直接控」
// 画幅 / 纸张 / 配色 / 字体 / 四个维度全部可运行时覆盖
import { DesignToken, Paper, Archetype, Density } from '../types';
import { parsePaper, describePaper } from './paper';
import { fontFaceFromFiles, findFontFiles, listHostFonts } from './fonts';
import { hexToOklch, derivePalette, isHex } from './color';
import { RATIO_PRESETS, ratioPreset } from './catalog';
import { deriveRecipe, densityMultiplier, DENSITY } from './recipe';
import { FONT_SIZE_KEYS, FONT_SIZE_MIN, FONT_SIZE_MAX } from './type-parts';
import { frameFromGlobal } from './image-frame';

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
  archetype?: string;   // 版式原型（运行时换骨架，不换主题）
  density?: string;     // 密度档（运行时切呼吸感）
  // 页眉/页脚/封面 kicker 文案覆盖。三态：undefined=跟随主题（默认，字节不变）、
  // ''=移除该文案、非空=自定义。与 CLI --header/--footer/--cover-kicker 一一对应。
  header?: string;
  footer?: string;
  coverKicker?: string;
  // 页码 / TF 编号的右段。三态同上：undefined=跟随默认（字节不变）、''=移除、非空=模板。
  // 模板占位：{n}=当前页码、{total}=总页数；不写占位则按字面输出。
  pageNumber?: string;
  pageCode?: string;
  // 徽标 / 上一章 / 下一章：三态同上，默认 undefined（不渲染、字节不变）。
  // 未显式覆盖时由文档 frontmatter 的 badge/prev/next 填充（见 document-chrome.ts）。
  badge?: string;
  prev?: string;
  next?: string;
  // 全局字号倍率 0.6..2.0；1 = 跟随主题（默认，零影响）。只缩放字阶，不改留白/行高
  fontScale?: number;
  // 各部件字号独立覆盖（px），优先级高于 fontScale；缺省逐字节不变
  fontSizes?: Record<string, number>;
  // v2.6 全局默认图片装裱帧；单图 {...} 优先。缺省等价于 plain（逐字节不变）
  imageFrame?: string;
  imageBorder?: string;
  imageRotate?: number;
  imageTone?: string;
  // S1：字体文件（fontFiles）的允许根目录。Studio 传 [工作根]；CLI 不传（本机任意字体是正当能力）
  assetRoots?: string[];
}

// S8：字体族名直接进 CSS 声明，分号/花括号/尖括号/换行能截断声明或注入新规则
const BAD_FAMILY = /[;{}<>\r\n]/;
function assertSafeFamily(v: string, flag: string): string {
  if (BAD_FAMILY.test(v)) throw new Error(`${flag} 含非法字符（; { } < > 换行）：${v.slice(0, 60)}`);
  return v;
}

// 画幅比例表（宽:高）—— 真相在 catalog.ts，这里只做查表与像素换算
export function resolveCanvas(ratio?: string, size?: string): { width: number; height: number; label: string } | undefined {
  if (size) {
    const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
    if (!m) throw new Error(`--size 格式应为 宽x高（如 1080x1440），收到：${size}`);
    const w = Number(m[1]), h = Number(m[2]);
    // E10：0 / 超小 / 超大画幅会让排版与渲染崩掉 —— 明确边界与中文报错
    if (w < 160 || w > 8000 || h < 160 || h > 8000) {
      throw new Error(`--size 宽高须在 160..8000 之间（收到 ${w}x${h}）`);
    }
    return { width: w, height: h, label: `${m[1]}x${m[2]}` };
  }
  if (!ratio) return undefined;
  const r = ratioPreset(ratio);
  if (!r) throw new Error(`未知比例：${ratio}（可选 ${RATIO_PRESETS.map((x) => x.id).join(' / ')}）`);
  const width = 1080;                                  // 基准宽固定 1080，符合平台习惯
  const height = Math.round((width * r.h) / r.w);
  return { width, height, label: `${r.id} → ${width}x${height}` };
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
    type: { ...base.type, scale: [...base.type.scale], ...(base.type.sizes ? { sizes: { ...base.type.sizes } } : {}) },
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

  // ②' 版式配方：原型换骨架（DOM 装饰结构），密度换呼吸感（行高/段距/字阶）
  if (o.archetype || o.density) {
    const cur = token.recipe;
    const archetype = (o.archetype || cur?.archetype || 'editorial') as Archetype;
    const density = (o.density || cur?.density || 'normal') as Density;
    if (!(density in DENSITY)) throw new Error(`未知密度档：${density}`);
    token.recipe = deriveRecipe(archetype, density);
    notes.push(`版式：${archetype} / ${density}`);
    // 密度倍率作用在字阶与内边距上；normal 全为 1，缺省路径零影响
    const m = densityMultiplier(density);
    if (Math.abs(m.scaleMul - 1) > 0.001) {
      token.type.scale = token.type.scale.map((n) => Math.max(1, Math.round(n * m.scaleMul)));
    }
    if (Math.abs(m.cardPaddingMul - 1) > 0.001) {
      token.space.cardPadding = Math.round(token.space.cardPadding * m.cardPaddingMul);
    }
    // 行高与段距是 CSS 字面量，交给渲染层按 recipe.density 追加覆盖
  }

  // ②'' 全局字号倍率：一次作用于整条字阶，估算(layout)与实绘(html)同源。
  // 与画幅/密度正交连乘，但不改动 ①/②' 既有取整顺序 —— 已有组合输出逐字节不变。
  if (o.fontScale !== undefined) {
    const f = o.fontScale;
    if (typeof f !== 'number' || !Number.isFinite(f) || f < 0.6 || f > 2.0) {
      throw new Error(`--font-scale 须在 0.6..2.0 之间（收到 ${f}）`);
    }
    if (Math.abs(f - 1) > 0.001) {
      token.type.scale = token.type.scale.map((n) => Math.max(1, Math.round(n * f)));
      notes.push(`字号倍率：×${f.toFixed(2)}`);
    }
  }

  // ②''' 各部件字号独立覆盖（px）：优先级高于 fontScale，估算(layout)与实绘(html)同源
  if (o.fontSizes && Object.keys(o.fontSizes).length) {
    const sizes: Record<string, number> = { ...(token.type.sizes || {}) };
    const applied: string[] = [];
    for (const [k, v] of Object.entries(o.fontSizes)) {
      if (!FONT_SIZE_KEYS.includes(k)) throw new Error(`未知字号部件：${k}`);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < FONT_SIZE_MIN || v > FONT_SIZE_MAX) {
        throw new Error(`字号部件 ${k} 须在 ${FONT_SIZE_MIN}..${FONT_SIZE_MAX}px 之间（收到 ${v}）`);
      }
      sizes[k] = Math.round(v);
      applied.push(`${k}=${sizes[k]}`);
    }
    token.type.sizes = sizes;
    notes.push(`部件字号：${applied.join(' ')}`);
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
    const fam = o.fontFamily ? assertSafeFamily(o.fontFamily, '--font-family') : undefined;
    const r = fontFaceFromFiles(o.fontFiles, fam, o.assetRoots ? { roots: o.assetRoots } : undefined);
    // 追加而不是替换：子集字面（sans/mono）仍要被引用，用户字体只是又多一族
    token.fontFace = token.fontFace ? `${token.fontFace}\n${r.css}` : r.css;
    token.type.family = r.family;
    token.type.sansFamily = fam || r.family;
    notes.push(`字体：内嵌 ${o.fontFiles.length} 个文件 → "${r.family}"`);
  } else if (o.font) {
    const name = assertSafeFamily(o.font, '--font');
    // 先尝试在宿主机上找到同名字体文件并内嵌（跨机确定性最强）
    const files = findFontFiles(name, listHostFonts());
    if (files.length) {
      const r = fontFaceFromFiles(files, name);
      token.fontFace = token.fontFace ? `${token.fontFace}\n${r.css}` : r.css;
      notes.push(`字体："${name}"，宿主机内嵌 ${files.length} 个文件`);
    } else {
      notes.push(`字体："${name}"（宿主机未找到字体文件，依赖系统已安装该族）`);
    }
    token.type.family = name;
    token.type.sansFamily = name;
  }
  if (o.mono) {
    token.type.monoFamily = assertSafeFamily(o.mono, '--mono');
    notes.push(`等宽字体：${token.type.monoFamily}`);
  }

  // ⑤ 文案覆盖（页眉 / 页脚 / 封面 kicker）—— undefined 表示没传，保持主题原值。
  // 传 '' 表示移除，非空即自定义；三者独立，互不影响。
  // 同时以不可枚举标记记录哪些槽位被显式覆盖，供 document-chrome 判定
  // 「显式覆盖 > frontmatter > 主题默认」（JSON.stringify 不会带上此标记）。
  const explicit: Record<string, boolean> = {};
  if (o.header !== undefined) {
    token.chrome.brand = o.header;
    explicit.brand = true;
    notes.push(`页眉：${o.header === '' ? '移除' : o.header}`);
  }
  if (o.footer !== undefined) {
    token.chrome.footer = o.footer;
    explicit.footer = true;
    notes.push(`页脚：${o.footer === '' ? '移除' : o.footer}`);
  }
  if (o.coverKicker !== undefined) {
    token.chrome.coverKicker = o.coverKicker;
    explicit.coverKicker = true;
    notes.push(`封面标识：${o.coverKicker === '' ? '移除' : o.coverKicker}`);
  }
  if (o.pageNumber !== undefined) {
    token.chrome.pageNumber = o.pageNumber;
    explicit.pageNumber = true;
    notes.push(`页码：${o.pageNumber === '' ? '移除' : o.pageNumber}`);
  }
  if (o.pageCode !== undefined) {
    token.chrome.pageCode = o.pageCode;
    explicit.pageCode = true;
    notes.push(`页脚编号：${o.pageCode === '' ? '移除' : o.pageCode}`);
  }
  for (const [key, label] of [['badge', '徽标'], ['prev', '上一章'], ['next', '下一章']] as const) {
    const v = o[key];
    if (v !== undefined) {
      token.chrome[key] = v;
      explicit[key] = true;
      notes.push(`${label}：${v === '' ? '移除' : v}`);
    }
  }
  if (Object.keys(explicit).length) {
    Object.defineProperty(token, '__tfExplicitChrome', { value: explicit, enumerable: false, configurable: true });
  }

  // ⑥ 全局默认图片装裱帧（v2.6）：白名单校验，非法明确报错；缺省不挂字段，逐字节不变
  const globalFrame = frameFromGlobal(o);
  if (globalFrame) {
    token.imageFrame = globalFrame;
    notes.push(`图片装裱：${globalFrame.kind || '跟随预设'}${globalFrame.rotate !== undefined ? ` / 旋转 ${globalFrame.rotate}°` : ''}`);
  }

  return { token, notes };
}
