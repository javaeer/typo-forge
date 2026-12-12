# TypoForge（印造）施工图

> 项目代号：**TypoForge（印造）**
> 一句话定位：一套**确定性、纯规则、离线优先**的图文排版基础设施——一次创作，多端自适应出版。
> 文档版本：v0.1 ｜ 状态：待开工 ｜ 读者：工程实现者

---

## 0. 为什么是它（设计出发点）

现有开源项目（md-poster / CardPress / mopai-cli / PostForge 等）本质都是「Markdown → HTML/CSS → 浏览器截图」。它们解决了有无，但有三个天花板：

1. **模板固定**：用户只能在有限模板里挑，无法按内容结构自动匹配版式。
2. **排版粗糙**：没有真正的字体排印（字距、基线网格、标点压缩、孤行控制），全靠用户手调。
3. **各端割裂**：公众号 / 小红书 / X 各写一套转换逻辑，无法共享设计系统。

TypoForge 的打法是**升维**：不做模板工具，做**排版引擎 + 设计系统**。用规则、算法、约束求解替代 AI，换来 100% 可控、可复现、零调用成本。

---

## 1. 定位与边界

### 1.1 核心原则

- **确定性（Determinism）**：同样输入永远同样输出，可版本控制、可 diff。
- **纯规则（Rule-based）**：零 AI、零大模型、零 API Key，所有"智能"来自启发式规则与约束求解。
- **离线优先（Offline-first）**：本地运行，内容不出本机。
- **设计系统驱动（Token-driven）**：版式由 Design Token 参数化，而非硬编码模板。

### 1.2 做什么 / 不做什么

| 做 ✅ | 不做 ❌ |
|-------|---------|
| 结构化内容解析与语义标注 | 内容创作 / 改写（不碰写作） |
| 规则驱动的版式自动匹配 | 文生图 / 图生图（不碰 AI 生成） |
| 约束求解排版、智能分页 | 云服务端 / 用户账号体系 |
| 多平台自适应输出 | 追求"生成惊艳图片"（追求的是稳定与可控） |
| 设计系统与主题继承 | 跟风大模型能力 |

> 边界划清楚：我们是**排版引擎**，不是写作工具，也不是 AI 工具。

---

## 2. 架构总览

```
┌─────────────────────────────────────────────────────────┐
│  ① 内容层   Parser：源文件 → ContentIR                  │
├─────────────────────────────────────────────────────────┤
│  ② 理解层   Annotator：规则标注语义 / 密度 / 特征        │
├─────────────────────────────────────────────────────────┤
│  ③ 设计层   Tokens：主题解析 + 继承 + 品牌节奏           │
├─────────────────────────────────────────────────────────┤
│  ④ 排版引擎 Layout：版式决策 → 约束求解 → 分页/防溢出    │
├─────────────────────────────────────────────────────────┤
│  ⑤ 渲染层   Renderer：Playwright / SVG 直出             │
├─────────────────────────────────────────────────────────┤
│  ⑥ 分发层   Adapters：公众号 / 小红书 / X / PDF          │
└─────────────────────────────────────────────────────────┘
```

**数据流**：

```
源文件 → Parser → ContentIR → Annotator → LayoutPlan
       → ConstraintSolver → RenderTree → Renderer → PlatformAdapter → 产物
```

每一层可独立测试、可替换，层间只通过**数据契约**通信。核心层（①②③④）不依赖任何 IO / UI。

---

## 3. 技术栈

| 层 | 选型 | 理由 |
|----|------|------|
| 核心引擎 | TypeScript 5.x | Node + 浏览器通吃，类型安全 |
| 解析 | unified / remark / mdast | 成熟 AST 生态 |
| 字体度量 | opentype.js + fontkit | 真实字形度量、字距调整 |
| 约束求解 | 自研（Cassowary 思想） | 轻量、可控、零依赖 |
| 渲染 | Playwright（Chromium） | 像素级可控截图 |
| 兜底渲染 | SVG 直出（resvg-js） | 无浏览器环境可用 |
| CLI | oclif / Commander | 工程化命令行 |
| MCP Server | @modelcontextprotocol/sdk | 供 Agent 调用 |
| 编辑器 | React 18 + Vite + Tailwind | 生态成熟 |
| 富文本内核 | ProseMirror / TipTap | 源码双向绑定 |
| 测试 | Vitest + Playwright 截图快照 | 视觉回归 |

---

## 4. 仓库目录结构

```
typoforge/
├── packages/
│   ├── core/                 # 引擎核心（无 UI、无 IO）
│   │   ├── src/
│   │   │   ├── parser/       # mdast → ContentIR
│   │   │   ├── annotator/    # 规则标注语义
│   │   │   ├── layout/       # 版式决策 + 约束求解 + 分页
│   │   │   ├── typography/   # 字体度量、基线网格、字距
│   │   │   ├── tokens/       # Design Token 解析与继承
│   │   │   └── index.ts
│   │   └── package.json
│   ├── renderer-web/         # Playwright 渲染器
│   ├── renderer-svg/         # SVG 直出渲染器
│   ├── adapters/             # 平台适配器
│   │   ├── wechat.ts         # 公众号内联样式
│   │   ├── xhs.ts            # 小红书卡片
│   │   ├── x.ts              # 推文串
│   │   └── pdf.ts
│   ├── cli/                  # 命令行
│   ├── mcp/                  # MCP Server
│   └── studio/               # 可视化编辑器（React）
├── themes/                   # 官方设计系统
│   ├── base.yaml
│   ├── swiss.yaml
│   ├── editorial.yaml
│   └── terminal.yaml
├── fixtures/                 # 测试样例与黄金截图
├── docs/
├── pnpm-workspace.yaml
└── package.json
```

---

## 5. 核心数据模型

### 5.1 ContentIR（内容中间表示）

```ts
type BlockType =
  | 'heading' | 'paragraph' | 'list' | 'quote'
  | 'code' | 'table' | 'image' | 'kpi'
  | 'timeline' | 'comparison' | 'steps' | 'chart';

interface ContentIR {
  version: '1';
  meta: { title?: string; author?: string; locale: string };
  blocks: Block[];
}

interface Block {
  id: string;                 // 稳定 ID，用于 diff / 定位
  type: BlockType;
  src?: SourceRange;          // 回溯到源文件位置
  props: Record<string, unknown>;
  children?: Block[];
  annotate?: Annotation;      // 语义层产出
}

interface Annotation {
  intent: 'define' | 'compare' | 'sequence' | 'evidence' | 'narrate';
  density: number;            // 0-1，内容密度
  depth: number;              // 层级深度
  features: string[];         // ['has-number','has-code','cjk-heavy']
}
```

### 5.2 DesignToken（设计系统契约）

```ts
interface DesignToken {
  id: string;
  extends?: string;           // 主题继承
  color: {
    bg: string; fg: string; muted: string; accent: string;
    surface: string; border: string;
  };
  type: {
    family: string;           // 'Noto Serif SC'
    scale: number[];          // 模数字阶 [12,14,16,20,26,34,44,56]
    weight: number[];
    lineHeight: number;
    tracking: Record<string, number>;  // 字距微调
  };
  space: { unit: number; steps: number[] };
  grid: { columns: number; gutter: number; baseline: number };
  radius: Record<string, number>;
  shadow: Record<string, string>;
  canvas: { width: number; ratio: string };  // 1080 / 3:4
}
```

### 5.3 LayoutPlan 与约束

```ts
interface LayoutPlan {
  theme: string;
  slots: Slot[];              // 版式槽位
  constraints: Constraint[];
}

type Constraint =
  | { kind: 'align'; target: string; edge: 'left'|'center'|'baseline' }
  | { kind: 'ratio'; target: string; value: number }
  | { kind: 'maxLines'; target: string; value: number }
  | { kind: 'keepTogether'; targets: string[] }      // 孤行控制
  | { kind: 'noOverflow'; target: string; priority: 1|2|3 };
```

---

## 6. 关键算法（伪代码）

### 6.1 语义标注器（纯规则）

```python
def annotate(block):
    features = []
    if contains_number(block) and block.type == 'list': features += ['has-number']
    if block.type == 'code': features += ['has-code']
    if cjk_ratio(block) > 0.6: features += ['cjk-heavy']

    # 意图判定规则表（有序，命中即停）
    if block.type == 'table' or looks_like_pros_cons(block):
        intent = 'compare'
    elif block.type == 'list' and 'has-number' in features:
        intent = 'sequence'
    elif block.type == 'quote' or block.type == 'kpi':
        intent = 'evidence'
    elif block.type == 'heading':
        intent = 'define'
    else:
        intent = 'narrate'

    return Annotation(intent, density=calc_density(block),
                      depth=block.depth, features=features)
```

### 6.2 版式决策器

```python
LAYOUT_RULES = [
    (match_intent='evidence',  density='high',   layout='kpi-card'),
    (match_intent='compare',   always=True,      layout='comparison'),
    (match_intent='sequence',  always=True,      layout='steps-flow'),
    (match_intent='define',    depth<=1,         layout='section-title'),
    (features=['cjk-heavy'],   always=True,      layout='cjk-prose'),   # 中文专版
]

def decide_layout(annotations, token):
    plan = LayoutPlan(token)
    for ann in annotations:
        rule = first_match(LAYOUT_RULES, ann)
        plan.slots.append(make_slot(rule.layout, ann))
    apply_brand_rhythm(plan)     # 节奏：标题-正文-图交替，避免连续同类
    return plan
```

### 6.3 约束求解 + 分页（核心）

```python
def paginate(slots, canvas, token):
    pages, page, used = [], Page(canvas), 0
    for slot in slots:
        h = measure(slot, token)               # 真实字体度量
        if used + h > canvas.usable_height:
            # 尝试拆分：按句子 / 列表项 / 代码行
            parts = try_split(slot, canvas.usable_height - used)
            if parts:
                page.add(parts[0]); flush(page); pages.append(page)
                page, used = Page(canvas), measure(parts[1])
                page.add(parts[1])
            else:
                flush(page); pages.append(page)
                page, used = Page(canvas), 0
                page.add(slot); used = h
        else:
            page.add(slot); used += h

    apply_widow_orphan(page)                   # 消除孤行寡行
    align_to_baseline_grid(page, token.grid.baseline)
    return pages
```

### 6.4 防溢出重试循环（保证 100% 不翻车）

```python
def render_with_retry(plan, token, max_attempts=5):
    for attempt in range(max_attempts):
        render_tree = solve(plan, token)
        overflow = detect_overflow(render_tree)   # 像素级检测
        if not overflow:
            return render_tree
        # 按优先级降级：缩小字号 → 收紧行距 → 减内边距 → 强制拆页
        token = relax(token, overflow, priority=attempt)
    raise RenderError('无法在约束内排版，请检查内容密度')
```

---

## 7. 设计系统规范

主题文件为 YAML，支持继承：

```yaml
id: editorial
extends: base
color:
  bg: "#F9F9F6"
  fg: "#1A1A1A"
  accent: "#C0392B"
type:
  family: "Noto Serif SC"
  scale: [12, 14, 16, 20, 26, 34, 44, 56]
  lineHeight: 1.9
grid:
  columns: 8
  baseline: 8
canvas:
  width: 1080
  ratio: "3:4"
```

---

## 8. 接口协议

### 8.1 CLI

```bash
typoforge render input.md --theme editorial --platform xhs -o out/
typoforge check input.md              # 排版前体检：密度/溢出预警
typoforge theme list                  # 列出设计系统
typoforge serve                       # 启动 Studio
```

### 8.2 MCP Server（供 Agent 调用）

```
tools:
  - name: typoforge_render
    input: { markdown, theme?, platform?, canvas? }
    output: { files: Path[], manifest: RenderManifest }
  - name: typoforge_preview
    input: { markdown, theme? }
    output: { html: string }
```

### 8.3 TypeScript 编程接口

```ts
import { compile } from '@typoforge/core';
const result = await compile(markdown, { theme: 'editorial', platform: 'xhs' });
// result: { ir, plan, pages, manifest }
```

---

## 9. 分期里程碑

| 阶段 | 周期 | 交付物 | 验收标准 |
|------|------|--------|----------|
| **S0 地基** ✅ | 第 1 周 | core 骨架 + ContentIR + 解析器 + 3 个主题 | 能把一篇 Markdown 解析成 IR 并打印 AST |
| **S1 闭环** ✅ | 第 2-3 周 | 决策器 + 求解器 + Playwright 渲染 + 小红书适配器 | 10 篇样稿自动生成 1080px PNG，零溢出、零乱码 |
| **S2 多端** ✅ | 第 4 周 | 公众号/X/PDF 适配器 + CLI + MCP | 四端产物 + MCP 三工具全通，确定性哈希一致 |
| **S3 体验** ✅ | 第 5-6 周 | Studio 可视化编辑器 + 双向绑定 | 块大纲点选编辑、写回源码、重新排版闭环 |
| **S4 生态** ✅ | 第 7 周+ | 主题市场 + 团队品牌资产 + 插件 | 主题包导入导出/校验和、品牌覆盖、插件规则扩展均已实测 |

---

## 10. 测试策略

- **确定性测试**：同输入跑两次，产物哈希必须一致（防止意外引入随机性 / 时间依赖）。
- **视觉回归**：fixtures 目录维护黄金截图，CI 比对像素容差。
- **规则单测**：标注器、决策器、分页器各自独立测试，覆盖边界（超长代码、密集表格、纯中文）。
- **契约测试**：层间数据模型变更需通过 schema 校验。

---

## 11. 风险与对策

| 风险 | 等级 | 对策 |
|------|------|------|
| 中文字体授权 / 体积 | 高 | 内置开源字体（思源系列），支持子集化裁剪 |
| 约束求解性能 | 中 | 增量求解 + 缓存字体度量结果 |
| 平台样式清洗规则变化 | 中 | 适配器独立成包，规则外置可更新 |
| 视觉回归测试脆弱 | 低 | 黄金截图 + 阈值容差，CI 固定 Chromium 版本 |
| 纯规则难覆盖所有版式 | 中 | 保留手动覆盖接口（`:::layout` 指令），规则兜底、人工兜规则 |

---

> **进展**：施工图 S0–S4 全部落地并验证。四平台确定性哈希一致；MCP 三工具握手/调用全通；Studio 双向绑定浏览器实测写回成功；主题包校验和防篡改、品牌覆盖、插件规则均已实测生效。项目进入 v0.3，S4 之后的演进方向：更多平台适配器、主题市场在线化、可视化拖拽排版。
