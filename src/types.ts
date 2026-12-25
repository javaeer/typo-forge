// TypoForge 核心数据模型 —— 层间唯一契约
import type { ChartSpec } from './chart/types';
import type { ImageFrame } from './design/image-frame';

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'code'
  | 'divider'
  | 'table'
  | 'chart'
  | 'image'
  | 'directive'
  | 'deflist'
  | 'footnotes'
  | 'page-break';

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
  items?: string[];        // list 条目（扁平，兼容旧消费方）
  listTree?: ListItem[];   // list 条目（带层级与勾选态，渲染以它为准）
  ordered?: boolean;       // 是否有序列表
  listStart?: number;      // 有序列表的起始序号（跨页续排时用，让第二页从 11 接着数）
  lang?: string;           // code 语言
  codeContinued?: boolean; // code 跨页续块（A3-1：续页显示"代码续"标记）
  annotate?: Annotation;
  src?: SourceRange;       // 回溯源码位置（双向绑定用）
  table?: TableSpec;       // 表格块（type==='table' 时存在）
  chart?: ChartSpec;       // 图表块的结构化数据（type==='chart' 时存在）
  image?: ImageAsset;      // 图片块（type==='image' 时存在）
  directive?: Directive;   // 指令块（type==='directive' 时存在）
  defList?: DefItem[];     // 定义式列表（type==='deflist' 时存在）
  footnotes?: FootNote[];  // 文末注（type==='footnotes' 时存在）
  /**
   * 引用内的子块（v1.2 §23）：引用里出现表格/图片/列表/代码/嵌套引用时才有值。
   * 为空表示纯文本引用，走老的 text 路径 —— 这条「默认路径不变」是字节基线的守线。
   * 子块的 src 永远是**原文件绝对行号**（坑 23-b），回写才不会切错行。
   */
  children?: Block[];
  /**
   * 这个块被几层 `>` 包着（0/undefined = 正文）。
   * 回写时要把前缀补回去，否则 patchBlock 会把引用里的表格改成裸表格 —— 静默破坏结构。
   */
  quoteDepth?: number;
}

// 定义式列表：`术语` 换行 `: 定义`。一个术语可以有多条定义
export interface DefItem {
  term: string;   // 已转行内 HTML
  def: string;    // 已转行内 HTML
}

// 脚注：正文里的 [^1] 收成文末的"注"
export interface FootNote {
  id: string;       // 方括号里的标记（一般就用数字）
  text: string;     // 已转行内 HTML
  src?: SourceRange; // v3.0 审计 A1：每条定义自身的原文件行区间（含缩进续行），供表单无损回写
}

// 列表条目：depth=0 是顶层，checked 只在任务列表（- [ ]）里有值
export interface ListItem {
  text: string;            // 已转行内 HTML
  depth: number;
  checked?: boolean;
}

// 表格：GFM 风格。align 由分隔行的 :--- / :---: / ---: 决定
export type TableAlign = 'left' | 'center' | 'right';

export interface TableSpec {
  head: string[];          // 已转行内 HTML
  rows: string[][];
  align: TableAlign[];
}

// 指令块：Markdown 里的 :::stat / :::quote / :::steps —— 语义化版式，不是普通段落
export type DirectiveKind = 'stat' | 'quote' | 'steps';

export interface Directive {
  kind: DirectiveKind;
  value: string;           // stat：数值字面量（"87%"）；quote：署名；steps：''
  label: string;           // stat：说明句（短，一句话）
  note: string;            // stat：补充行（来源/口径），可空
  items: string[];         // steps：步骤条目
}

// 数值拆成「数字 + 单位」，让 87% 的 % 比 87 小一号（少这一号就是廉价模板感）
export interface StatParts { num: string; unit: string }

// 图片资产：编译期就把文件读成 data URI + 尺寸，渲染层保持纯函数
export interface ImageAsset {
  src: string;             // 源码里写的路径（错误信息与诊断用）
  alt: string;             // 题注（同时是 alt）
  width: number;           // 原始像素宽（编译期探测）
  height: number;          // 原始像素高
  uri?: string;            // data:image/...;base64,... —— 内嵌后跨机字节一致
  frame?: ImageFrame;      // v2.6 单图装裱帧（块级 {...} 解析；缺省走全局/预设）
}

export interface ContentIR {
  version: '1';
  meta: { title?: string; locale: string; source?: string; frontmatter?: Record<string, string> };
  blocks: Block[];
  /** 解析期诊断（可选，默认路径为空数组不影响字节）。A1 脚注未定义引用、A4 预检规则共用 */
  diagnostics?: Diagnostic[];
}

/** 结构化诊断：规则编号 / 严重等级 / 源码行 / 原因 / 建议 / 是否阻止导出 */
export interface Diagnostic {
  rule: string;          // 规则编号，如 FN-001
  severity: 'error' | 'warning' | 'info';
  line?: number;         // 0-based
  message: string;
  suggestion?: string;
  blocksExport: boolean;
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
  onStage?: (stage: string, detail: string) => void;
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

// 纸张：背景纹理/图案/图像。全部确定性生成（无随机、无外部请求）
export type PaperKind = 'solid' | 'grid' | 'dots' | 'lines' | 'linen' | 'gradient' | 'noise' | 'image';

export interface Paper {
  kind: PaperKind;
  color?: string;        // 纹理色，缺省取 color.border
  opacity?: number;      // 0–1，缺省 1
  size?: number;         // 纹理单元 px，缺省按 kind 取
  angle?: number;        // lines/gradient 角度，缺省 0
  from?: string;         // gradient 起始色，缺省 color.bg
  to?: string;           // gradient 结束色，缺省 color.surface
  image?: string;        // image: 本地路径或 data URI（走 base64 内嵌）
  fit?: 'cover' | 'contain' | 'repeat';  // image 铺法，缺省 cover
  blend?: string;        // mix-blend-mode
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
    codeBg?: string;                // C3：代码块底色令牌（浅色主题不配置时逐字节不变）
    codeFg?: string;                // C3：代码块文字令牌
    palette?: string[];              // 工厂派生的同源多色板（与正文同源）
  };
  type: {
    family: string;
    monoFamily: string;
    sansFamily?: string;             // 无衬线族（小标题/页眉），缺省用 Noto Sans CJK SC
    scale: number[];
    weight: number[];
    lineHeight: number;
    sizes?: Record<string, number>;  // 各部分字号独立覆盖（px），缺省逐字节不变
  };
  space: { unit: number; cardPadding: number };
  radius: number;
  canvas: { width: number; height: number };
  chrome: { brand: string; footer: string; coverKicker?: string; pageNumber?: string; pageCode?: string;
            badge?: string; prev?: string; next?: string };
  paper?: Paper;                     // 纸张/背景；缺省 solid(color.bg)
  fontFace?: string;                 // 注入的 @font-face CSS（宿主机字体内嵌）
  recipe?: LayoutRecipe;             // 缺省时渲染层按 editorial/normal 等价派生
  imageFrame?: ImageFrame;           // v2.6 全局默认装裱帧；缺省等价于 plain（逐字节不变）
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
  /** C4：排版可观测性提示（宽表/紧贴页脚），仅在 Studio 卡片角标展示，不写入产出 HTML */
  warnings?: { page: number; kind: 'wide-table' | 'tight-fit'; message: string }[];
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
