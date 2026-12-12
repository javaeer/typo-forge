# TypoForge 图表引擎施工图 · Chart Engine Blueprint

> 立据人：TypoForge 工程组　|　版本：v0.4-design　|　状态：**待开工**
> 一句话命题：给"图文"补上那个"图"——一个**确定性、纯规则、SVG 直出**的图表排版引擎，让图表和正文走同一条六层流水线、同一套 Design Token、同一个确定性保证。
>
> 这份文档是"立图为证"：先钉死契约、算法、验收标准，再动代码。开工时不得偏离本图；偏离须在此处留修订记录。

---

## 0. 设计纲领（五条铁律）

| # | 铁律 | 含义 | 违背的后果 |
|---|------|------|-----------|
| 1 | **数据真实** | 图表的每个数都来自用户输入的 CSV/JSON，引擎绝不插值、不估算、不"美化"数据 | AI 生图的原罪——数据乱编，一眼假 |
| 2 | **确定性** | 同输入 → 同 SVG 字节。禁 `Math.random`、禁 `Date.now`、禁浮点裸输出 | 破坏 TypoForge 立身之本（哈希一致） |
| 3 | **矢量直出** | 图表以 SVG 字符串产出，不截图、不依赖运行时 JS 库 | Chart.js 与截图方案的通病：换环境就变 |
| 4 | **Token 同源** | 配色、字体、字号、圆角、线宽全部从 DesignToken 派生，与正文同主题 | 图表和正文"两张皮"，这是弟弟们的典型翻车点 |
| 5 | **一等公民** | 图表是一种 Block，走解析→标注→决策→分页→渲染→适配全流程，不是外挂 | 外挂会导致分页、双向绑定、多端适配全部失效 |

---

## 1. 现状与缺口（为什么单独立项）

当前 `src/` 能力盘点（已核实）：

- `parser.ts`：只认 6 种块（heading / paragraph / list / quote / code / divider），无图表入口。
- `types.ts`：`BlockType` 无 `chart`；`DesignToken` 无图表语义色（series palette）。
- `layout.ts`：`decideVariant` / `estimateHeight` 无图表分支。
- `renderer.ts`：`renderSlot` 无图表 variant；`buildHTML` 无 SVG 样式。
- `adapters.ts`：四端适配无图表处理。

**结论**：图表在当前架构里没有任何位置。本施工图定义新增模块与对六层的逐层改动，改完仍是同一个引擎，不是外挂一个 `chart.js`。

---

## 2. 总体架构（图表作为一等公民）

```
CSV / JSON 数据
      │  §4 图表语法（fenced code block）
      ▼
① 内容层  parser.ts ──► Block{ type:'chart', chart:ChartSpec, text:原始CSV }
      │
② 理解层  annotator.ts ──► intent=compare|sequence, features+=['has-chart']
      │
③ 设计层  chart/palette.ts ──► 从 DesignToken 派生色阶（确定性）
      │
④ 排版层  chart/scale.ts + chart/render.ts ──► SVG 字符串
      │        layout.ts 决定变体与高度、参与全局分页
      │
⑤ 渲染层  renderer.ts ──► SVG 注入 buildHTML，随页面截图/PDF 输出
      │
⑥ 分发层  adapters.ts ──► 公众号内联 SVG / X 图片卡 / PDF 矢量 / PNG 卡片
```

**六层改动清单**

| 层 | 文件 | 改动 |
|----|------|------|
| ① 内容 | `parser.ts` | 识别 `chart:` 语言的代码块，调用 `chart/parse.ts` 产出 `ChartSpec`，挂到 `block.chart`；`text` 保留原始 CSV 供双向绑定回写 |
| ① 契约 | `types.ts` | `BlockType` 增加 `'chart'`；`Block` 增加 `chart?: ChartSpec`；新增 `ChartSpec` 等类型 |
| ② 理解 | `annotator.ts` | 图表块标注 `intent`（timeline→sequence，其余→compare）、`features` 加 `has-chart`、`density` 按数据点计 |
| ③ 设计 | `chart/palette.ts` | 从 `token.color.accent` 派生 N 色序列（黄金角 HSL 旋转） |
| ④ 排版 | `layout.ts` | `decideVariant` 返回 `chart-bar` / `chart-line` / `chart-timeline` / `chart-pie`；`estimateHeight` 按图表类型与数据密度算确定性高度 |
| ④ 算法 | `chart/scale.ts`、`chart/label.ts`、`chart/render.ts` | 尺度、刻度、标签避让、SVG 生成（详见 §6） |
| ⑤ 渲染 | `renderer.ts` | `renderSlot` 注入 SVG；`buildHTML` 增加 `.chart-*` 样式；防溢出重试对 SVG 同样有效 |
| ⑥ 分发 | `adapters.ts` | 公众号内联 SVG + PNG 兜底；X 转图片卡；PDF 矢量直出；PNG 卡片随页 |

---

## 3. 数据契约（`src/chart/types.ts`）

```ts
export type ChartType = 'bar' | 'line' | 'timeline' | 'pie' | 'stacked-bar';

export interface ChartSeries {
  name: string;
  color?: string;          // 显式指定则覆盖 token 派生
}

export interface ChartOptions {
  title?: string;
  unit?: string;           // 轴/标签单位，如 "万"
  horizontal?: boolean;    // bar 横置
  sorted?: 'asc' | 'desc' | 'none';
  showValues?: boolean;    // 数据点标注数值
  yTicks?: number;         // 期望刻度数，默认 5
  maxCategories?: number;  // 超出则降采样，默认 40
}

export interface ChartSpec {
  type: ChartType;
  categories: string[];         // x 轴 / 标签维度
  series: ChartSeries[];        // 数据系列（多序列=分组柱状/多折线）
  values: number[][];           // values[seriesIdx][categoryIdx]
  options: ChartOptions;
  sourceFormat: 'csv' | 'json'; // 解析来源，回写时保持格式
}
```

**Block 扩展**（`types.ts`）：

```ts
export interface Block {
  // ... 现有字段
  chart?: ChartSpec;   // 新增：仅 type==='chart' 时存在
}
```

**契约不变量**（解析后必须成立，违反即报错、不静默降级）：

1. `categories.length >= 1` 且 `series.length >= 1`。
2. `values.length === series.length`，且每行长度 === `categories.length`。
3. 所有 `values` 均为有限数（拒绝 `NaN` / `Infinity` / 空串）。
4. `type==='pie'` 时 `series.length === 1` 且所有值非负。
5. `type==='timeline'` 时 `categories` 可解析为日期或有序数字。

---

## 4. 图表语法（Markdown 扩展）

复用现有 fenced code block，以 `chart:` 为语言标识，内容为 CSV（默认）或 JSON：

**柱状图（CSV）**
````markdown
```chart bar
月份,活跃用户,新增用户
1月,120,34
2月,158,51
3月,201,66
```
````

**时间线（JSON，带 options）**
````markdown
```chart timeline
{"options":{"title":"产品里程碑","showValues":true},
 "categories":["2024Q1","2024Q2","2024Q3","2024Q4"],
 "series":[{"name":"阶段"}],
 "values":[[1,2,3,4]]}
```
````

**语法约束**

- 首行为表头：第 1 列是 `categories` 标签列，其余列是 `series` 名。
- `chart link` / `chart pie` 等类型名必须属于 `ChartType`。
- 可在代码块首行用 `title=xxx unit=万` 等 `key=value` 覆盖 options（CSV 模式）；JSON 模式直接写 `options`。
- 原始文本存 `block.text`，保证 Studio 双向绑定能原样回写。

---

## 5. 模块与目录结构

```
src/
├─ chart/
│  ├─ types.ts       §3 数据契约
│  ├─ parse.ts       §6.1 CSV/JSON → ChartSpec，校验与归一化
│  ├─ scale.ts       §6.2-6.3 nice ticks + 尺度映射
│  ├─ palette.ts     §6.4 DesignToken → 色阶
│  ├─ label.ts       §6.5 中文宽度模型 + 标签避让
│  ├─ shapes.ts      §6.7 bar/line/timeline/pie 坐标与图元
│  ├─ render.ts      §6.6 ChartSpec → 确定性 SVG 字符串（纯函数）
│  └─ index.ts       统一导出 chartToSVG / parseChart
├─ parser.ts        识别 chart 块
├─ types.ts         扩展 Block / ChartSpec
├─ annotator.ts     图表标注
├─ layout.ts        图表变体与高度
├─ renderer.ts      SVG 注入
└─ adapters.ts      四端分发
examples/
└─ chart-demo.md    四种图表样稿（验收基准）
```

**铁律**：`src/chart/**` 全部为**纯函数模块**，不得 `import fs` / `import path` / `import playwright`，保证可被 Studio 前端直接复用（未来浏览器版零改动）。

---

## 6. 关键算法（伪代码）

### 6.1 CSV/JSON 确定性解析与校验

```
parseChart(raw, format):
  spec = format=='json' ? JSON.parse(raw) : parseCSV(raw)
  assert(spec.categories.length >= 1)          // 不变量 1
  assert(spec.values.length == spec.series.length)
  for row in spec.values:
    assert(row.length == spec.categories.length)
    assert(all(Number.isFinite(v) for v in row)) // 不变量 3
  if spec.type=='pie':
    assert(spec.series.length==1 && all(v>=0))   // 不变量 4
  spec.options = {defaults..., ...spec.options}  // 固定默认值
  return spec                                    // 无随机、无排序副作用

parseCSV(raw):
  lines = raw.split('\n').filter(nonEmpty)       // 不去重、不改序
  header = splitCSV(lines[0])                    // 支持引号包裹的逗号
  categories = []; values = header[1..].map(()=>[])
  for line in lines[1..]:
    cells = splitCSV(line)
    categories.push(cells[0])
    for j in 1..header.length-1: values[j-1].push(Number(cells[j]))
  return {categories, series: header[1..].map(name=>({name})), values}
```

### 6.2 Nice Ticks（改进 Heckbert 1-2-5）

> 让刻度落在"人看着舒服"的整数上（0/5/10 而非 0/3.7/7.4）——这是排版内功，不是画图技巧。

```
niceTicks(min, max, target=5):
  if min == max: max = min + 1
  range = max - min
  rough = range / target
  mag = 10 ** floor(log10(rough))
  residual = rough / mag
  step = residual < 1.5 ? 1 : residual < 3 ? 2 : residual < 7 ? 5 : 10
  step *= mag
  lo = floor(min/step)*step
  hi = ceil(max/step)*step
  ticks = []
  for v = lo; v <= hi + step*1e-9; v += step:
    ticks.push(round(v, 6))                      // 消除浮点累积误差
  return {ticks, lo, hi, step}
```

### 6.3 尺度映射

```
序数尺度（bar/categories）:
  bandW = plotW / categories.length
  center(i) = plotX + bandW*(i + 0.5)

线性尺度（y 轴）:
  y(v) = plotY + plotH - (v - lo)/(hi - lo) * plotH

时间尺度（timeline）:
  日期 → 归一化为 [0,1] 的天数差；非日期则按 categories 索引等距
```

### 6.4 配色派生（DesignToken → 图表色阶）

```
palette(token, n):
  base = hexToHSL(token.color.accent)            // 与正文强调色同源
  colors = []
  for i in 0..n-1:
    h = (base.h + i * 137.508) % 360             // 黄金角，保证系列间区分度
    s = clamp(base.s - i*2, 35, 75)
    l = clamp(base.l + (i%3)*7, 38, 62)
    colors.push(hslToHex(h, s, l))               // 确定性，无随机抖动
  return colors
```

> 若 `series[i].color` 显式指定，则覆盖 `colors[i]`——品牌资产（§S4）可直接锁定系列色。

### 6.5 中文宽度模型 + 标签避让

```
charWidth(ch, fontSize):                         // 无字体文件时的确定性估算
  if isCJK(ch):        return fontSize * 1.00
  if isDigitUpper(ch): return fontSize * 0.62
  if isLower(ch):      return fontSize * 0.52
  return fontSize * 0.30                         // 空格/标点

textWidth(s, fontSize) = sum(charWidth(c, fontSize) for c in s)

placeLabels(items, availH, fontH):               // 贪心避让，首尾必留
  slots = floor(availH / fontH)
  if items.length <= slots: return all(visible)
  step = ceil((items.length-1) / (slots-1))
  keep = {0, last} ∪ {i : i%step==0}
  return items.map((it,i)=> keep.has(i) ? visible : omitted)
```

> 升级路径（C4）：接入 `opentype.js` 读取实际字体度量，替换估算模型；但默认路径必须保持零依赖确定性。

### 6.6 SVG 确定性直出（铁律 2 的落点）

```
chartToSVG(spec, token, W, H):
  ctx = {W, H, token, plot:{x,y,w,h}, ticks:niceTicks(...), palette:palette(...)}
  parts = []
  parts.push(svgOpen(W, H))                      // 固定属性顺序
  parts.push(background(token.color.bg))
  parts.push(grid(ctx))                          // 网格线，固定线宽/颜色
  parts.push(axes(ctx))                          // 轴 + 刻度标签（fmt 固定 2 位）
  parts.push(shapes.draw(spec, ctx))             // §6.7 图元
  parts.push(legend(ctx, spec))                  // 多序列图例
  parts.push(svgClose())
  return parts.join('')

fmt(n) = Number(n).toFixed(2).replace(/\.00$/,'')  // 统一浮点，杜绝尾差

svgOpen(W,H):
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H
       + '" viewBox="0 0 '+W+' '+H+'" role="img">'   // 属性顺序写死，不嵌入时间
```

**确定性红线**：输出中禁止出现时间戳、`Math.random`、对象枚举顺序依赖、`toPrecision` 变体。所有浮点经 `fmt()`。

### 6.7 各图形坐标与图元

| 类型 | 图元 | 坐标映射要点 |
|------|------|-------------|
| `bar` | `<rect>` | 分组柱：`bandW/(series+gap)` 分配宽度，同组相邻；`showValues` 时柱顶 `<text>` |
| `line` | `<polyline>` + `<circle>` | 多序列折线按 palette 分色；数据点圆半径固定；可选面积填充（低透明） |
| `timeline` | 基线 + 节点 + 标签 | 主轴水平，节点交替上下排布避让；标签用 `placeLabels` 控制密度 |
| `pie` | `<path>`（弧形） | 角度按值占比累加；起始角固定 -90°；>6 扇区时合并尾部为"其他" |
| `stacked-bar` | 多段 `<rect>` | 同柱内自底向上累加；段间无缝；总和标注在柱顶 |

---

## 7. 渲染层与排版层集成

**`renderSlot` 新增分支**：

```ts
case 'chart-bar': case 'chart-line': case 'chart-timeline': case 'chart-pie': {
  const svg = block.chart ? chartToSVG(block.chart, token, chartW, chartH) : '';
  return `<div class="slot chart-slot">${svg}${caption(block)}</div>`;
}
```

- `chartW = token.canvas.width - 2*cardPadding`，`chartH` 由 `estimateHeight` 同款公式算出（保证估算=实绘）。
- `buildHTML` 增加 `.chart-slot svg{display:block;width:100%;height:auto}` 与标题样式。
- 防溢出重试对 SVG 同样生效：整体 `scale` 降级时，SVG 随容器等比缩小，不糊（矢量）。

**`estimateHeight` 新增分支**：

```
case 'chart-bar': case 'chart-stacked-bar':
  return base + categories.length * rowH + (showValues ? 40 : 0)
case 'chart-line':
  return base + 320                              // 折线固定画布，密度由标签避让控制
case 'chart-timeline':
  return base + 240
case 'chart-pie':
  return base + 360
```

> `base` 含标题 + 图例 + 内边距；所有系数为常量，确定性。

---

## 8. 四端适配策略

| 平台 | 处理方式 | 注意点 |
|------|---------|--------|
| **xhs / PNG** | SVG 随页面截图，矢量渲染后光栅化 | 高 DPI 下文字锐利；需验证字体嵌入 |
| **wechat** | 正文内联 `<svg>`；同时输出 PNG `<img>` 兜底 | 微信编辑器可能过滤 `<svg>`，兜底图保证不丢 |
| **x** | 图表单独导出 PNG 卡，附在推文串对应位置 | X 对 SVG 支持差，必须转图 |
| **pdf** | SVG 直出为矢量，文字可搜索可复制 | 天然优势；确定性日期归一化沿用现有逻辑 |

---

## 9. 确定性保证清单（验收必查）

- [ ] 同一 `chart-demo.md` 渲染两次，四端产物哈希**逐字节一致**。
- [ ] 输出 SVG 中无时间戳、无随机属性、无浮点尾差（全文匹配 `\.00` / `NaN` / `Infinity` 应为 0）。
- [ ] 数值格式统一经 `fmt()`，属性顺序固定（可用字符串快照测试）。
- [ ] 配色在两种主题（editorial / swiss）下均来自各自 `token.color.accent`，无硬编码色值。
- [ ] 数据输入顺序即输出顺序，不因对象枚举顺序变化。

---

## 10. 分期里程碑与验收标准

| 阶段 | 周期 | 交付 | 验收标准 |
|------|------|------|---------|
| **C0 契约与解析** | 3 天 | `chart/types.ts`、`chart/parse.ts`、parser 接入 | `chart-demo.md` 四种语法解析为合法 `ChartSpec`，非法数据明确报错 |
| **C1 尺度与刻度** | 3 天 | `chart/scale.ts`、`chart/palette.ts` | nice ticks 输出 0/5/10 类整数；两主题色阶可复现且同源 |
| **C2 SVG 渲染** | 1 周 | `chart/shapes.ts`、`chart/render.ts`，四种图形 | 四种图 SVG 肉眼无重叠、无溢出、标签不丢；确定性自查通过 |
| **C3 集成六层** | 1 周 | annotator/layout/renderer 改动 + 四端适配 | 图表块参与分页、随页出图；四端产物齐全 |
| **C4 精修与回归** | 1 周 | `chart/label.ts`、中文宽度、全量确定性回归 | 标签避让生效；四端双次哈希一致；README/施工图更新 |

---

## 11. 风险与对策

| 风险 | 影响 | 对策 |
|------|------|------|
| SVG 中文字体宽度估算不准 | 标签溢出/裁切 | 默认用保守宽度模型 + 留 10% 余量；C4 接 `opentype.js` 精算 |
| 公众号过滤 `<svg>` | 图表不显示 | 同步输出 PNG `<img>` 兜底（已有 Playwright 渲染能力） |
| 数据量大导致 SVG 膨胀 | 文件过大、渲染慢 | `maxCategories=40` 降采样 + 数据点上限，超限明确提示 |
| 负值 / 零值 / 缺失值 | 坐标错乱 | 契约不变量拒绝非有限数；零值画最小可见高度；负值扩展 y 轴到负区间 |
| `pie` 扇区过多 | 图例爆炸 | >6 合并尾部为"其他"，图例最多 6 行 |
| 图表与正文主题漂移 | 视觉两张皮 | 铁律 4：所有视觉量取自 token，快照测试锁死 |

---

## 12. 和"弟弟们"的差异（为什么这是大哥）

| 维度 | 弟弟们（AI 生图 / Chart.js 套壳） | TypoForge 图表引擎 |
|------|----------------------------------|-------------------|
| 数据来源 | AI 编造 / 硬编码 | 用户 CSV/JSON，逐值校验，绝不改写 |
| 输出 | 位图截图 / 运行时画布 | **确定性 SVG 矢量**，可 diff、可版本控制 |
| 主题 | 图表和正文两套样式 | **同一 DesignToken**，换肤全端一致 |
| 确定性 | 不可复现 | **同输入同字节**，哈希一致 |
| 集成 | 外挂，分页/适配各管各 | **一等公民 Block**，走完整六层 |
| 成本 | API 调用 / 浏览器运行时 | 零依赖、零 API、离线可跑 |

---

## 13. 接口协议

**CLI**

```bash
typoforge render examples/chart-demo.md --theme editorial --platform xhs -o out-chart
# 图表块自动识别，无需额外开关
typoforge chart check examples/chart-demo.md    # 新增：只校验图表块契约
typoforge chart preview examples/chart-demo.md  # 新增：输出 SVG 到 stdout 预览
```

**TypeScript API**

```ts
import { parseChart, chartToSVG } from './chart';
const spec = parseChart(raw, 'csv');
const svg  = chartToSVG(spec, token, 900, 400);
```

**MCP Server**

- 新增工具 `typoforge_chart`：入参 `{ markdown, theme }`，返回 `{ specs, svgs }`，供 Agent 生成图文时调用。

**Studio**

- 左侧源码里写 `chart:` 代码块 → 右侧实时预览图表 SVG；块大纲显示图表缩略标识；双向绑定回写原始 CSV。

---

## 14. 修订记录

| 日期 | 版本 | 变更 | 签核 |
|------|------|------|------|
| — | v0.4-design | 初版立据，待开工 | — |
| — | v0.4.0 | **全线完工**：C0 契约/解析、C1 尺度/配色、C2 SVG 渲染（五图形）、C3 六层集成+四端适配、C4 精修回归全部落地 | 已验收 |

## 验收记录（v0.4.0）

| 验收项 | 结果 |
|--------|------|
| 五种图表（bar/line/pie/timeline/stacked）实际出图、逐张肉眼检查 | ✅ 无乱码、无重叠、无溢出 |
| 不变量校验（非数值/行数不匹配/饼图负值） | ✅ 明确报错，不静默降级 |
| SVG 双次渲染字节一致 | ✅ 哈希 `27114cb8…` 一致 |
| SVG 禁用项扫描（NaN/Infinity/undefined/时间戳） | ✅ 均为 0 |
| 四端适配（xhs/wechat/x/pdf） | ✅ 公众号内嵌 5 个 SVG、X 转真实数据摘要、PDF 矢量 |
| PDF 双次哈希一致 | ✅ `dd5dd0f6…` |
| 换肤：柱子强调色随主题变 | ✅ `#c0392b` → `#c91d1d` |
| MCP `typoforge_chart` 工具 | ✅ 正常返回 SVG |
| 自检 | ✅ 全通过 |

> **过程中修复的真实 bug**：① 一行多 key=value 选项解析（`unit` 被吞进标题）；② y 轴刻度 x 锚点错误导致压绘图区；③ 图例宽度算小被截断；④ 柱状图高度公式 overhead 占比过大致刻度重叠（加刻度抽稀+调高公式）；⑤ 饼图按 series 而非扇区着色导致 3/4 扇区变黑；⑥ 时间线数值标注与竖线重叠（按语义去掉）。

---

> **开工口令**：从 C0 起，先把 `chart-demo.md` 的四种图表解析成合法 `ChartSpec` 并打印快照——契约立住，后面才不会返工。
