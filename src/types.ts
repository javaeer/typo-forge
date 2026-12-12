// TypoForge 核心数据模型 —— 层间唯一契约
import type { ChartSpec } from './chart/types';

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'code'
  | 'divider'
  | 'chart';

export type Intent = 'define' | 'compare' | 'sequence' | 'evidence' | 'narrate';

export interface Annotation {
  intent: Intent;
  density: number;   // 0-1
  depth: number;
  features: string[];
}

export interface SourceRange {
  start: number;   // 起始行（0-based）
  end: number;     // 结束行（含）
}

export interface Block {
  id: string;
  type: BlockType;
  text: string;
  level?: number;          // heading 层级
  items?: string[];        // list 条目
  ordered?: boolean;       // 是否有序列表
  lang?: string;           // code 语言
  annotate?: Annotation;
  src?: SourceRange;       // 回溯源码位置（双向绑定用）
  chart?: ChartSpec;       // 图表块的结构化数据（type==='chart' 时存在）
}

export interface ContentIR {
  version: '1';
  meta: { title?: string; locale: string; source?: string };
  blocks: Block[];
}

// ===== 印钞机三刀：版式配方 / 主题配方 / 平台注册表（施工图 §三）=====

// 版式原型：决定 DOM 结构与装饰语言，不只是换色
export type Archetype = 'editorial' | 'swiss' | 'minimal' | 'bold' | 'brutalist';
export type Density = 'compact' | 'normal' | 'relaxed' | 'spacious' | 'airy';

// ① 版式配方 —— 进入 DesignToken.recipe，渲染层据此生成 CSS/DOM
export interface LayoutRecipe {
  archetype: Archetype;
  grid: {
    columns: number;                 // 栅格栏数（editorial=1, swiss=12）
    gutter: number;                  // 栏间距（space.unit 倍数）
    align: 'start' | 'center' | 'justify';
  };
  ornament: {
    headingRule: 'left-bar' | 'underline' | 'overline' | 'none';
    ruleWeight: number;              // 装饰线粗细 px
    coverMark: 'solid-bar' | 'dot' | 'number' | 'none';
    listMarker: 'leading-zero' | 'dash' | 'bullet' | 'bracket';
    corner: 'square' | 'rounded' | 'cut';
  };
  density: Density;
  typeRatio: number;                 // 模数字阶比率 [1.15, 1.5]
  chromeLayout: 'top-bottom' | 'sidebar' | 'none';
}

// ② 主题配方 —— 工厂输入，一行配置派生一套主题
export interface ThemeRecipe {
  base: string;
  hue: number;                       // 0-360
  archetype: Archetype;
  density: Density;
  name?: string;
}

// ③ 平台适配器 —— 注册表契约
export type OutputKind = 'image' | 'html' | 'text' | 'pdf' | 'data';

export interface AdaptContext {
  ir: ContentIR;
  plan: LayoutPlan;
  token: DesignToken;
  outDir: string;
}

export interface PlatformAdapter {
  id: string;
  label: string;
  kind: OutputKind;
  maxChars?: number;
  render(ctx: AdaptContext): Promise<AdaptResult>;
}

export interface AdaptResult {
  outputs: { file: string; width?: number; height?: number }[];
  detail?: Record<string, unknown>;
}

export interface DesignToken {
  id: string;
  extends?: string;
  name: string;
  color: {
    bg: string;
    fg: string;
    muted: string;
    accent: string;
    surface: string;
    border: string;
    palette?: string[];              // 工厂派生的同源多色板（与正文同源）
  };
  type: {
    family: string;
    monoFamily: string;
    scale: number[];
    weight: number[];
    lineHeight: number;
  };
  space: { unit: number; cardPadding: number };
  radius: number;
  canvas: { width: number; height: number };
  chrome: { brand: string; footer: string };
  recipe?: LayoutRecipe;             // 缺省时渲染层按 editorial/normal 等价派生
}

// 保留旧的 AdaptResult 引用出处（原定义在 adapters.ts，此处统一到契约层）

export interface LayoutSlot {
  block: Block;
  variant: string;         // 版式变体，如 cover / numbered-list / prose
  estimated: number;       // 估算高度（px）
}

export interface LayoutPlan {
  theme: string;
  slots: LayoutSlot[];
  pages: LayoutSlot[][];
  constraints: string[];
}

export interface RenderManifest {
  engine: string;
  version: string;
  theme: string;
  platform: string;
  input: string;
  deterministic: boolean;
  outputs: { file: string; width: number; height: number }[];
  generatedAt: string;
  note: string;
}
