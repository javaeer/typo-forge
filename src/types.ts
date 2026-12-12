// TypoForge 核心数据模型 —— 层间唯一契约

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'code'
  | 'divider';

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
}

export interface ContentIR {
  version: '1';
  meta: { title?: string; locale: string; source?: string };
  blocks: Block[];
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
}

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
