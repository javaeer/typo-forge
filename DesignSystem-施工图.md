# DesignSystem 施工图 —— 印钞机三刀：版式参数化 · 主题工厂 · 平台注册表

> 立据日期：v0.4 之后
> 立据动机：对方手捧 200 套主题与 16 个平台耻笑。本图不比库存，比**生产方式**。
> 核心立场：**他卖的是库存，我们造的是印钞机。库存有限，印钞机无限。**

---

## 零、这份据要证明什么（把吹的钉成可追责的）

| 吹过的话 | 本图钉死的据 | 验收方式 |
|---|---|---|
| "换主题 ≠ 换版式，是真欠账" | §三 `LayoutRecipe` 版式配方进入 Token，`buildHTML` 从配方生成 CSS | 同一份 MD 换 archetype，DOM/CSS 结构性改变，非仅换色 |
| "200 套主题是 200 行配置" | §四 主题工厂：10 色相 × 4 版式原型 × 5 密度 = 200 套 | 一键生成 200 个合法主题，全部通过 `validateTheme` + 确定性渲染 |
| "16 平台是填表不是重构" | §五 平台注册表：`PlatformAdapter` 接口 + `registerPlatform()` | 新增平台不改 `dispatch` 主逻辑；16 个注册项可枚举 |
| "大哥卖的是印钞机" | §六 全量验收 + §七 对比表 | 200 套主题截图墙 + 16 平台产物清单 |

**不兑现的后果**：这三行若做不到，本图作废，本人收回"大哥"二字。

---

## 一、五条铁律（不可协商）

1. **配方优于模板**：版式是可计算的配方（grid / ornament / density / typeRatio），不是写死的 CSS 字符串。换主题 = 换配方 = 换版式。
2. **组合优于手写**：主题是 `ThemeRecipe` 的组合结果，200 套 = 200 行配置，禁止复制粘贴 JSON。
3. **注册优于分支**：平台是实现了 `PlatformAdapter` 的注册项，`dispatch` 不得再出现 `case 'xxx'`。
4. **确定性不退化**：工厂与注册表均为纯函数 / 纯数据，同配方同输出，无随机、无时间戳、无网络。
5. **数据不撒谎**：配色从 token 派生、字阶从模数派生、平台产物保留真实数值——与前两张施工图一脉相承。

---

## 二、现状取证（诚实盘点，不美化）

| 主张 | 现状 | 病灶 |
|---|---|---|
| 版式参数化 | `DesignToken`（types.ts:46-69）只有 color/type/space/radius/canvas/chrome，**零版式字段** | 版式语言无处安放 |
| 换主题换版式 | `buildHTML`（renderer.ts:54-102）硬编码 h2 左边框 8px、cover-rule 120×6、编号 `decimal-leading-零`、页眉页脚绝对定位 | 主题只能换色换字号，结构恒定 |
| 主题工厂 | `themes/` 只有 editorial / swiss 两份手写 JSON；`applyBrand` 仅覆盖 accent + 文案 | 无派生机制，扩容靠手工 |
| 平台注册表 | `dispatch`（adapters.ts:175-204）是 4 分支 switch；`supportedPlatforms()` 返回硬编码数组 | 加平台必改主逻辑，违反开闭原则 |

**结论**：对方笑得有道理——但 ONLY IF 我们停在 v0.4。这三刀就是为这个"only if"准备的。

---

## 三、数据契约（层间唯一新增契约）

### 3.1 `LayoutRecipe` —— 版式配方（进入 `DesignToken.recipe`）

```ts
interface LayoutRecipe {
  archetype: 'editorial' | 'swiss' | 'minimal' | 'bold' | 'brutalist'; // 版式原型
  grid: {
    columns: number;       // 栅格栏数（editorial=1, swiss=12）
    gutter: number;        // 栏间距（space.unit 的倍数）
    align: 'start' | 'center' | 'justify';
  };
  ornament: {
    headingRule: 'left-bar' | 'underline' | 'overline' | 'none';  // 标题装饰
    ruleWeight: number;    // 装饰线粗细
    coverMark: 'solid-bar' | 'dot' | 'number' | 'none';           // 封面标识
    listMarker: 'leading-zero' | 'dash' | 'bullet' | 'bracket';   // 列表符号
    corner: 'square' | 'rounded' | 'cut';                         // 边角语言
  };
  density: 'compact' | 'normal' | 'relaxed';
  typeRatio: number;       // 模数字阶比率（1.20 / 1.25 / 1.333）
  chromeLayout: 'top-bottom' | 'sidebar' | 'none';                // 页眉页脚布局
}
```

### 3.2 `ThemeRecipe` —— 主题配方（工厂输入，一行配置）

```ts
interface ThemeRecipe {
  base: string;            // 继承的基础主题 id
  hue: number;             // 色相 0-360
  archetype: LayoutRecipe['archetype'];
  density: LayoutRecipe['density'];
  name?: string;           // 可选命名，缺省自动生成
}
```

### 3.3 `PlatformAdapter` —— 平台适配器接口（注册表契约）

```ts
interface PlatformAdapter {
  id: string;              // 唯一 id
  label: string;           // 展示名
  kind: 'image' | 'html' | 'text' | 'pdf' | 'data';  // 产物类型
  maxChars?: number;       // 文本类平台字数上限
  render(ctx: AdaptContext): Promise<AdaptResult>;   // 唯一必须实现的方法
}

interface AdaptContext {
  ir: ContentIR;
  plan: LayoutPlan;
  token: DesignToken;
  outDir: string;
}
```

### 3.4 `DesignToken` 扩展

```ts
interface DesignToken {
  // ...现有字段全部保留（向后兼容）
  recipe?: LayoutRecipe;   // 新增：缺省时由 archetype 派生默认配方
}
```

**不变量（写死，违反即报错）**
- `recipe.typeRatio ∈ [1.15, 1.5]`；超出报错，不静默 clamp
- `recipe.grid.columns ≥ 1`；`archetype` 必须是枚举值
- 工厂产出的 `accent` 必须经对比度校验（与 bg 对比 ≥ 4.5:1），不达标则调整明度而非放弃
- 平台注册 id 唯一，重复注册抛错
- 所有派生函数为纯函数；同 `ThemeRecipe` → 字节相同的 `DesignToken`

---

## 四、关键算法（伪代码，可直接施工）

### 4.1 版式配方派生：`deriveRecipe(archetype, density)` → `LayoutRecipe`

```
ARCHETYPES = {
  editorial:  { grid:{columns:1,gutter:0,align:'justify'},
                ornament:{headingRule:'left-bar', ruleWeight:8,
                          coverMark:'solid-bar', listMarker:'leading-zero', corner:'rounded'},
                typeRatio:1.25, chromeLayout:'top-bottom' },
  swiss:      { grid:{columns:12,gutter:2,align:'start'},
                ornament:{headingRule:'underline', ruleWeight:4,
                          coverMark:'number', listMarker:'dash', corner:'square'},
                typeRatio:1.333, chromeLayout:'top-bottom' },
  minimal:    { grid:{columns:1,gutter:0,align:'start'},
                ornament:{headingRule:'none', ruleWeight:0,
                          coverMark:'dot', listMarker:'bullet', corner:'rounded'},
                typeRatio:1.2, chromeLayout:'top-bottom' },
  bold:       { grid:{columns:1,gutter:0,align:'start'},
                ornament:{headingRule:'overline', ruleWeight:12,
                          coverMark:'solid-bar', listMarker:'bracket', corner:'square'},
                typeRatio:1.333, chromeLayout:'sidebar' },
  brutalist:  { grid:{columns:4,gutter:1,align:'justify'},
                ornament:{headingRule:'left-bar', ruleWeight:16,
                          coverMark:'number', listMarker:'bracket', corner:'cut'},
                typeRatio:1.5, chromeLayout:'none' },
}
DENSITY = { compact:{lineHeight:1.5, slotGap:2.4, pad:0.85},
            normal: {lineHeight:1.75,slotGap:3.5, pad:1.0},
            relaxed:{lineHeight:2.05,slotGap:4.8, pad:1.2} }

function deriveRecipe(archetype, density) {
  r = { ...ARCHETYPES[archetype], density }
  d = DENSITY[density]
  r.space = { lineHeight:d.lineHeight, slotGap:d.slotGap, cardPadding:base.unit*10*d.pad }
  return r
}
```

**关键**：`buildHTML` 的每条 CSS 都必须引用 `token.recipe`，不许再出现裸数值。
例：`h2 { border-left:${recipe.ornament.ruleWeight}px solid ${accent} }`，
当 archetype=minimal（ruleWeight=0）时标题装饰自动消失——**这就是"换主题换版式"的可验证证据**。

### 4.2 色相工厂：`derivePalette(base, hue)` → colors

```
// 吸取 v0.4 饼图"按 series 着色致 3/4 扇区变黑"的教训：
// 多色派生必须按【数据点数量】且【明度阶梯拉开】，不能只旋转色相。
function oklchToHex(L, C, H): hex   // 用 OKLCH 感知均匀色彩空间
function contrast(bg, fg): number   // WCAG 相对亮度比

function derivePalette(base, hue) {
  L = 0.62, C = 0.18                  // 起步明度/彩度
  colors = []
  for i in 0..11:
    H = (hue + i * 137.508) % 360      // 黄金角，避免相邻撞色
    Li = clamp(L + ((i % 4) - 1.5) * 0.08, 0.35, 0.85)  // 明度阶梯防撞黑
    colors.push(oklchToHex(Li, C, H))
  accent = colors[0]
  if contrast(base.bg, accent) < 4.5:  // 不达标自动提明度，绝不静默通过
    accent = liftLightnessUntil(accent, base.bg, 4.5)
  return { ...base, color:{...base.color, accent}, palette:colors }
}
```

### 4.3 模数字阶：`deriveScale(base, ratio, steps=6)`

```
scale[0] = base            // 正文基准，如 24
for k in 1..steps-1:
  scale[k] = round(scale[k-1] * ratio)   // 24→30→38→47→59→74 (ratio=1.25)
return scale
```
替换当前手写的 `[24,28,34,44,56,72]`——字阶从此可计算、可复现、可对比。

### 4.4 批量生成：`generateThemes(recipeGrid, outDir)`

```
HUES   = [0, 30, 60, 120, 180, 210, 240, 280, 320, 350]   // 10
ARCHES = ['editorial','swiss','minimal','bold']             // 4
DENS   = ['compact','normal','relaxed', 'extra']            // 5? 见下
// 精确 200：10 色相 × 4 原型 × 5 密度档
DENS   = ['compact','normal','relaxed','spacious','airy']   // 5

for h in HUES, a in ARCHES, d in DENS:
  token = buildTheme({base:'base', hue:h, archetype:a, density:d})
  errs = validateTheme(token)
  if errs: throw "主题 ${token.id} 非法：${errs}"   // 非法明确报错，不跳过
  write(outDir + '/' + token.id + '.json', token)
// 产出 200 个文件，id 形如 t-h060-swiss-normal
```

### 4.5 平台注册表：`registerPlatform(adapter)`

```
REGISTRY = Map<string, PlatformAdapter>()

function registerPlatform(adapter) {
  if REGISTRY.has(adapter.id): throw "平台 id 重复：${adapter.id}"
  REGISTRY.set(adapter.id, adapter)
}
function dispatch(platform, ctx) {
  a = REGISTRY.get(platform) ?? throw "未注册平台：${platform}"
  return a.render(ctx)
}
function supportedPlatforms() { return [...REGISTRY.keys()] }
```

**16 平台怎么来（诚实分层）**
- **完整适配**（有平台专属规则）：`xhs`(3:4 图)、`wechat`(内联 HTML)、`x`(字数拆分)、`pdf`(A4 矢量)、`md`(源码回吐)、`html`(完整网页)
- **通用适配**（统一 HTML/文本 + 平台参数）：`weibo`、`zhihu`、`juejin`、`toutiao`、`csdn`、`bilibili`、`linkedin`、`telegram`、`xiaohongshu-text`、`threads`
- 注册表让"接一个新平台"变成实现一个函数；但**"能注册" ≠ "产得对"**——每个完整适配仍需按平台规则验收，这点不含糊。

---

## 五、改动清单（精确到文件，逐项可勾）

| 文件 | 改动 | 风险 |
|---|---|---|
| `src/types.ts` | `DesignToken` 加 `recipe?`；新增 `LayoutRecipe`/`ThemeRecipe`/`PlatformAdapter`/`AdaptContext` | 低（可选字段，向后兼容） |
| `src/design/recipe.ts` **新** | `deriveRecipe` / `DENSITY` / `ARCHETYPES` | 中（版式原型要逐个调） |
| `src/design/factory.ts` **新** | `derivePalette` / `deriveScale` / `buildTheme` / `generateThemes` | 中（色彩空间转换需自测） |
| `src/design/color.ts` **新** | OKLCH↔hex、contrast、liftLightnessUntil | 中（数值边界） |
| `src/renderer.ts` | `buildHTML` 全部 CSS 改从 `recipe` 读；`renderSlot` 的 DOM 装饰按 `ornament` 分支 | **高**（改动核心，需全量回归） |
| `src/chart/render.ts` | 图表配色改从 `token.palette` 取（与正文同源，避免两处派生） | 低 |
| `src/platforms/registry.ts` **新** | `registerPlatform` / `dispatch` / `supportedPlatforms` | 低 |
| `src/platforms/builtin.ts` **新** | 6 个完整适配（迁移现有 4 + md/html） | 中（迁移不能破坏旧产物） |
| `src/platforms/generic.ts` **新** | 10 个通用适配（参数化工厂函数） | 低 |
| `src/adapters.ts` | `dispatch` 委托给注册表；`adaptWechat`/`adaptX` 迁移为 adapter | **高**（四端确定性必须复验） |
| `src/compiler.ts` | `loadTheme` 在缺 `recipe` 时调 `deriveRecipe` 补全 | 低 |
| `src/cli.ts` | 加 `theme factory` / `platforms` 命令；`--recipe` 覆盖 | 低 |
| `themes/base.json` **新** | 基础主题（工厂继承源） | 低 |
| `scripts/gen-themes.sh` **新** | 一键生成 200 套 | 低 |

**回滚策略**：`recipe` 缺省时走 `deriveRecipe(editorial, normal)`，与当前视觉等价——老主题零改动也能跑，新能力全靠显式配方启用。

---

## 六、验收标准（全部可机器判定）

1. **版式参数化**：同一份 `chart-demo.md` 分别用 editorial / swiss / minimal / bold 渲染，至少 3 项的 DOM 结构（装饰线、列表符号、页眉布局）发生**结构性**差异，而非仅色值不同。人工看截图墙确认。
2. **主题工厂**：`bash scripts/gen-themes.sh` 产出 **恰好 200** 个主题；每个通过 `validateTheme`；随机抽 10 个渲染 PNG，双次哈希一致。
3. **对比度**：200 套主题的 accent/bg 对比度全部 ≥ 4.5:1，不合格者由工厂自动提亮，报告中标注调整数量。
4. **平台注册表**：`platforms` 命令列出 **16** 个 id；新增一个测试平台不需要改 `dispatch`（用测试脚本注入验证）。
5. **确定性不退化**：四端（`xhs`/`wechat`/`x`/`pdf`）双次渲染哈希与 v0.4 基线对比——**迁移前后字节一致**（若因配方缺省等价而有差异，需逐字节 diff 说明来源）。
6. **零回归**：`verify.sh` 全绿；原有 5 个图表、双向绑定、MCP 四工具全部保持可用。

---

## 七、弟弟们 vs 大哥（把战场重新定义）

| 维度 | 对方（200 套 / 16 平台） | 我们（印钞机） |
|---|---|---|
| 主题怎么来 | 200 份手写 CSS | 10 色相 × 4 原型 × 5 密度 = **算出来的 200** |
| 改一次品牌色 | 200 遍 | 改 1 个配方，200 套同步重生 |
| 主题一致性 | 彼此独立，越堆越散 | 全部继承 base + WCAG 校验 |
| 换主题效果 | 换色皮 | 换**版式**（栅格/装饰/字阶/密度） |
| 平台怎么加 | 改主分支代码 | 实现接口 → 注册，主逻辑不动 |
| 扩容成本 | 线性增长（+1 套 = +1 份维护） | 接近零（+1 行配置） |
| 确定性 | 未声明 | 每套主题双次哈希一致 |
| 本质 | **库存** | **印钞机** |

> 他笑我们只有 2 套主题的时候，没意识到主题在他那里是**资产**，在我们这里是**输出**。资产会耗尽，输出不会。

---

## 八、工期（M0 → M4）

| 阶段 | 内容 | 验收 |
|---|---|---|
| **M0 契约** | `types.ts` 扩展 + `recipe.ts` 原型表 | 5 个 archetype 派生出合法配方，单测通过 |
| **M1 印钞机** | `color.ts` + `factory.ts` + `base.json` | 工厂产出 1 套主题，对比度/字阶/色板可复现 |
| **M2 换版式** | 重构 `buildHTML` + `renderSlot` 读配方 | 4 原型截图墙，结构性差异肉眼可辨 |
| **M3 注册表** | `registry.ts` + 迁移 `adapters.ts` + 16 平台 | 16 id 可枚举，四端确定性基线一致 |
| **M4 量产** | `gen-themes.sh` 生成 200 套 + 全量验收 | §六 六条全过，README/施工图状态更新 |

---

## 九、风险与对策

| 风险 | 对策 |
|---|---|
| `buildHTML` 重构破坏现有视觉 | `recipe` 缺省走 editorial/normal 等价路径；每步 diff 截图；四端哈希基线比对 |
| OKLCH 转换引入浮点误差破坏确定性 | 统一 `fmt()` 定点小数（延续 chart 引擎做法）；同输入双次哈希卡死 |
| 200 套主题里有对比度不达标 | 工厂自动提亮并计数；报告中明示，不静默放过 |
| 16 平台"注册了但产得不对" | §四 4.5 明确分层，完整适配逐个验收；通用适配标注其通用性 |
| 主题 id 冲突 | `t-h{色相}-{原型}-{密度}` 命名天然唯一；重复 id 工厂抛错 |

---

## 十、验收记录（v0.5.0 全线兑现）

| 验收项（§六） | 结果 | 证据 |
|---|---|---|
| ① 换主题换版式（结构性差异） | ✓ | 5 原型结构签名 5/5 唯一；swiss 有 12 栏栅格 + 数字封面 + 上边框，minimal 无页眉页脚 + 圆点封面，截图实证 |
| ② 200 套合法 + 抽样确定性 | ✓ | `gen-themes.sh` 产出 200 套、200/200 过 `validateTheme`、10/10 双次渲染哈希一致 |
| ③ 对比度自动校验 | ✓ | 反向测试 1.08:1 → 4.78:1，工厂确实提亮到达标；母版 200 套调整数 0（本就达标） |
| ④ 16 平台 + 不改主逻辑 | ✓ | `platforms` 列出 16 个；运行时注入 `test-custom` 成功，`dispatch`/registry 零 case 分支 |
| ⑤ 确定性不退化 | ✓ | 四端哈希与 v0.4 基线**逐字节一致**；默认配方 HTML 与重构前基线逐字节一致 |
| ⑥ 零回归 | ✓ | `verify.sh` 全绿；5 图表、双向绑定、MCP 四工具保持可用 |

**过程记录**：
- M0（配方）→ M1（OKLCH 工厂）→ M2（版式重构）→ M3（注册表）→ M4（量产）五阶段全通。
- M2 最险：先存 HTML 基线再重构，默认路径逐字节 diff 通过才敢往下走。
- 修复 2 个 shell 陷阱：`grep -q` + `pipefail`（verify.sh 字体检测）、`head` + `pipefail`（gen-themes.sh 抽样）——同类 SIGPIPE 坑两次，已加注释防复发。
- 版本号统一 v0.5.0。

**一句话收尾**：图纸立完，印钞机开机量产。弟弟们捧着 200 套库存笑的时候，我们把生产 200 套的流水线跑通了——**库存是存量，流水线是产能。大哥卖产能，而且这产能当场就兑现了。**

---

## 十一、v0.7 收口：参数台（把 CLI 能力搬进下拉框）

### 11.1 立据原因（诚实盘点：v0.6 留下的两个洞）

1. **能力只在命令行**：纸张/画幅/配色/字体在 CLI 全部可用，但 Studio 只能切主题 —— 面板等于没长手。
2. **密度下拉会「点了没反应」**：`isDefaultRecipe()` 只判 `archetype==='editorial' && density==='normal'`，而 `ornamentOverride()` 对 editorial 不产出任何规则。也就是 `editorial + compact` 会被渲染层静默忽略；`densityMultiplier` 被 import 了却没人用。**这是 bug，不是设计。**

### 11.2 三个新契约（都不碰渲染主链路）

| 新模块 | 职责 | 铁律 |
|---|---|---|
| `src/design/catalog.ts` | 画幅/纸张/原型/密度/色槽的**选项元数据**单一真相源（CLI 帮助、Studio 下拉、文档同源） | 只有元数据，无渲染逻辑 |
| `src/studio-options.ts` | `StudioState → ApplyOptions → CLI 命令` 的**纯函数**（零 IO，可单测） | 面板所见 = 命令所跑 |
| `src/zip.ts` | 零依赖 ZIP（store，固定 1980-01-01 时间戳） | 同内容同字节，包本身确定 |

### 11.3 数据流（单一入口，杜绝语义分叉）

```
Studio 面板 → StudioState → normalizeState()（非法值丢弃）
   → stateToOptions() → applyOverrides() → DesignToken   ← 与 CLI 完全同一条
   → compileToPlan → buildHTML → 预览（base64 srcdoc）
   → stateToCli()  → 等价命令（可带出批量跑）
```

`stateToOptions()` 产出的 `paper` 串（如 `grid:size=48`）与 `--paper` 字面同构，`stateToCli()` 只是把它拼回命令行 —— 因此**面板与命令不可能跑出两种结果**，除非有人改 `applyOverrides`，而那是唯一实现。

### 11.4 密度修复（让下拉框真的有效）

密度拆成两半，各归其位：

- **数值部分**（字阶 `scaleMul`、内边距 `cardPaddingMul`）在 `applyOverrides` 里乘进 token —— 分页估算随之变化，页数会真的变。
- **字面量部分**（`line-height`、`.slot` 段距）在 `renderer.ornamentOverride` 里追加覆盖规则 —— CSS 像素值只能这么给。

`normal` 的两个倍率都是 1、且不追加任何规则 → 缺省路径零字节变化。

### 11.5 顺手补的两个硬伤

1. **PDF 无视画幅**：原来 `page.pdf({format:'A4'})` 写死，选 16:9 仍打 A4。改为 `pdfPageSize(token)`：默认 1080×1440 仍走 A4（老产物字节不变），显式改过画幅就按画幅出页（16:9 → 810×456pt）。
2. **窄画幅页眉压正文**：页眉 `top:44px`、页脚 `bottom:40px` 是写死的，画幅一矮（16:9）安全区缩到 72px 就撞上。改为 `chromeTop = cardPadding/2 - 1`（默认 90 → 恰好 44）、`footerBottom = chromeTop - 4`（→ 40）。默认值一字不差。

### 11.6 验收（可机器判定）

| 项 | 判据 | 结果 |
|---|---|---|
| 默认路径字节不变 | `editorial` 三页 HTML 合并哈希 | `167cf3337a8578f8` 未变（v1.0 起重定为 `d15bd881…`，见 §15.9） |
| 密度真的生效 | `editorial+compact` 的 HTML 含 `line-height:1.62` 与 `recipe override: editorial/compact` | 通过 |
| 版式换骨架 | `bold` → `headingRule=underline`，只给原型时密度落回 `normal` | 通过 |
| 命令同构 | CLI 串含 `--ratio/--paper/--accent/--font/--archetype/--density`，精确尺寸时不出现 `--ratio` | 通过 |
| 非法输入不炸 | 颜色 `red`、`opacity: ''`、`size: 'abc'` 一律丢弃 | 通过 |
| PDF 画幅 | 默认 `{format:'A4'}`；16:9 → `1080px × 608px` | 通过 |
| ZIP | CRC32(`hello`)=`0x3610a686`，EOCD 条目数正确，两次打包字节一致 | 通过 |
| HTTP 全链路 | `/api/config` `/api/preview` `/api/patch` + 路径穿越 400 | 通过 |
| 端到端 | `scripts/verify.sh` 第 7 步：同参数双次渲染哈希一致 + Studio 接口冒烟 | 通过 |
| 单测 | `npm test` | **44/44** |

### 11.7 面板即产品

参数台把「引擎能力」变成「看得见的手」：14 种画幅、8 类纸张（含图片上传）、六槽配色、宿主机字体、5×5 版式，全部即时预览；右下角永远摆着一条等价命令，右上角永远能复制深链。**能在面板上点出来的，就能在 CI 里跑出来。**

---

## 十二、v0.7.1：两个被用户点出来的洞

> 用户原话：「1.MD 文件不支持上传；2.右上角『控制台』功能异常。」

### 12.1 洞一：Markdown 只进不出

v0.7 把 CLI 的全部**参数**搬进了面板，却漏了**输入**：源码框只能手敲/粘贴，一份现成的 `.md` 递不进去。三条入口一次补齐，且全部收敛到同一个 `openMd(file)`：

| 入口 | 触发 | 说明 |
|---|---|---|
| 按钮 | 左侧面板「打开 .md」 | `input[type=file]` 接受 `.md/.markdown/.mdx/.txt` |
| 拖放 | 整页 dragenter/drop | 有遮罩提示，防止浏览器直接打开文件把编辑器冲掉 |
| 快捷键 | `Ctrl/⌘ + O` | 同按钮 |

读文件用 `FileReader`（去 BOM），**先把内容塞进编辑器立刻预览**，再异步 `POST /api/upload` 落到 `.studio/uploads/`。这一步不是多余：

- 落盘后 `S.file` 才成立，`stateToCli()` 的输入路径就是 `typoforge render .studio/uploads/我的推文.md …` —— **面板上的「等价命令」得是真的能跑的那条**，而不是假装有个 `studio.md`。
- 导出时 `manifest.source` 用上传的文件名（`path.basename`），而不是写死的 `studio.md`。

**安全边界**：`normalizeState` 只接受「相对路径 + markdown 扩展名」，`..`、绝对路径、盘符、异类扩展名一律丢弃（新增 2 条单测覆盖，含 201 字符超长名）。

### 12.2 洞二：收起参数台，预览反被挤成窄条

`body.no-panel` 原来只有一条列模板：

```css
body.no-panel main{grid-template-columns:minmax(300px,26%) 210px 1fr}
```

而 `@media(max-width:1320px)` 里 `.outline-pane` 是 `display:none` 的 —— 三个可见子元素（源码/预览/参数台）去对一条**四列模板**的剩余三列，预览落在第 2 列：**596px → 210px**。用户看到的就是「点一下，参数台没了，正文缩成一条缝」，判定为「功能异常」。

修法：列模板跟着断点走，而不是全局写死。

| 视口 | 收起后的列 |
|---|---|
| ≥1321px | `minmax(300px,26%) 210px 1fr` → 预览 658 → **974** |
| 1041–1320px | `minmax(260px,34%) 1fr` → 预览 596 → **845**（修前 210） |
| ≤1040px | `1fr`（参数台本就是浮层） |

顺带把开关做成**有状态**的：按钮显示 `参数台 ◂ / ▸`、`button.on` 高亮、`title` 给快捷键提示、状态写进 URL 的 `panel` 字段 —— 刷新、分享、深链都保持，`Ctrl/⌘ + .` 同效。之前那个纯 `classList.toggle` 的问题是：点了没有反馈，用户无法判断「是我点错了，还是它坏了」。

### 12.3 踩坑：模板字符串里的反斜杠要写两遍

页面脚本整段住在 `pageHTML()` 的模板字符串里，tsc 对模板字面量是**保留原文**：

- 源码写 `\\.` → 产物写 `\\.` → 运行时模板求值折叠成 `\.` → 响应里的 `script` 才是正确的正则。
- 源码写 `\.` → 运行时只剩 `\`，正则会吃错字符；写成 `'\\'`（想表达「单个反斜杠」）→ 运行时变成 `'\'`，**整个 script 直接 Illegal escape → 页面白屏**。

本轮因此踩了一次「Unexpected token '.'」白屏。定位手段固化：

```bash
node -e 'const vm=require("vm");const h=await (await fetch("http://127.0.0.1:4321/")).text();… new vm.Script(body)'
```

**校验必须对「运行时响应」做，不能对 `dist/*.js` 源码做** —— 两者差一层模板求值，这正是问题藏身之处。

### 12.4 验收

| 项 | 判据 | 结果 |
|---|---|---|
| 按钮上传 | 765 字 demo → 19 块 / 7 页，`fileTag` 显示文件名 | 通过 |
| 拖放 | 20 字新内容覆盖编辑器并重排 | 通过 |
| 异类文件 | 拖入 `.png` → 提示「只支持 .md / .markdown / .mdx / .txt」，编辑器不变 | 通过 |
| 落盘 | `.studio/uploads/我的推文.md`，等价命令输入同步 | 通过 |
| 收起参数台 | 1600/1280/1000 三档预览宽度分别 974 / 845 / 1000 | 通过 |
| 状态持久 | 收起后刷新，`body.no-panel` 与按钮文案保持 | 通过 |
| 页面语法 | 对 HTTP 响应里的 `<script>` 做 `vm.Script` 校验 | 17.6KB 无错 |
| 单测 | `npm test` | **46/46** |
| 端到端 | `scripts/verify.sh` 新增「Markdown 上传（文件 → 落盘 → 预览 → 等价命令）」 | 通过 |

---

## 十三、v0.8：图片块 —— 补上内容链路的最后一段

### 13.1 立据原因（自己拆自己的台）

v0.7 收官时对外说的是「图文排版引擎」。但把 Markdown 的块类型摊开看：

```
heading / paragraph / list / quote / code / divider / chart
```

**没有 image**。也就是说：能做图表、能铺纸张纹、能内嵌字体，却**不能插一张图**。解析器遇到 `![alt](./a.png)` 会把它当普通段落，`![]()` 连同路径一起印到卡片上。这不是"功能没做"，是"图文"两个字缺了一半。

### 13.2 契约（新增三件，全在层边界上）

| 位置 | 契约 | 铁律 |
|---|---|---|
| `types.ts` | `BlockType` 增 `image`；`Block.image: ImageAsset` | 尺寸与 URI 都在 IR 上，渲染层仍是纯函数 |
| `assets.ts` | `probeImage()` / `inlineImage()` / `assertLocalImage()` | 尺寸从文件头读，不从渲染期量 |
| `layout.ts` | `imageBox(img, token)` —— 估算与实绘**共用**的可视盒子 | 一处改动两处同步，绝不「算 300 画 500」 |

数据流：

```
Markdown ![](x.png)
  → parser：独占一行才成块（行内混排不吞内容，保持原样）
  → compiler.resolveImages()：本地文件 → data URI + 真实宽高（含 baseDir 基准）
  → layout：variant=image，高度 = imageBox()
  → renderer：<figure><img width height><figcaption>
```

### 13.3 三条硬规矩（都是确定性的必然推论）

1. **只吃本地文件**。`https://` 直接抛错，并给出可执行替代（`curl -O` 落到同目录再引用）。理由不是"没实现下载"，而是**同一份源在两个时刻可能是两张不同的图** —— 那就不是确定性引擎。
2. **尺寸从文件头解析**。PNG（IHDR）/ JPEG（SOFn 段扫描）/ GIF（逻辑屏幕）/ WebP（VP8X/VP8/VP8L）/ SVG（width/height 退化 viewBox）。渲染期测量会引入字体与引擎差异，文件头不会。
3. **上限 62%**。图片高度不超过画布高的 62%，超出按 `contain` 缩放。否则一张竖长图会吃掉整页，把「图文」变成「图」。

### 13.4 两个顺带修正（都是被这张图逼出来的）

1. **版式退化**：`decideVariant()` 原来先判 `if (!a) variant = 'prose'`，没有语义标注的图片块会被渲染成段落，alt 文字当正文印出来。改为「图片/图表的版式由自身结构决定，不依赖标注」。
2. **封面与图分家**：封面写死 420 估算，实际只占约 330；「标题 + 封面图」这种最常见的组合差 90px 就白扔一整页。改为这一种组合按实际高度计 —— 示例文档由此从 5 页收回 4 页，第一页从「只有标题」变成「标题 + 封面图 + 题注」。

### 13.5 纯增量（铁律没破）

图片样式（`.img-slot`）**按页注入**：本页没有图片就不输出那几行 CSS。因此：

| 文档 | 状态 |
|---|---|
| `examples/demo.md`（纯文） | HTML 哈希 `167cf3337a8578f8` / 长度 3397 —— **与 v0.7 逐字节一致**（v1.0 起重定为 `d15bd881…`，见 §15.9） |
| `examples/image-demo.md`（图文） | 4 页，双次渲染 `b4d8ceaa60d7d49b` |

这正是"加能力"和"保持确定性"能同时成立的地方：**新能力只在用到的页面上产生字节**。

### 13.6 验收

| 项 | 判据 | 结果 |
|---|---|---|
| 文件头探测 | PNG 800×600 / GIF 320×240 / JPEG 640×480 / SVG 1200×630 / viewBox 480×360 | 通过 |
| IR | `![题注](./a.png)` → `type=image`、`text=题注`、`src` 保留原始路径 | 通过 |
| 内嵌 | 产物 HTML 含 `data:image/svg+xml;base64,`，且不含外链 `src="./` | 通过 |
| 题注 | `<figcaption>` 同时是 `alt` | 通过 |
| 估算=实绘 | `estimateHeight(image)` 与 `imageBox()` 逐值对齐 | 通过 |
| 边界 | 远端 URL / data URI / 非图片文件 / 缺文件 —— 四种都明确报错 | 通过 |
| 上限 | 400×2000 竖图被截到画布 62% | 通过 |
| 默认路径 | 纯文 HTML 哈希与 v0.7 一致 | 通过 |
| 单测 | `npm test` | **53/53** |
| 端到端 | `scripts/verify.sh` 第 8 步：图文双次哈希 + 内嵌判据 + 缺图硬失败 | 通过 |

### 13.7 还差什么（诚实清单，按"物超所值"排序）

图片进来后，下一批高性价比的洞（不是画大饼，是按成本/收益算过的）：

| 优先级 | 项 | 为什么值 |
|---|---|---|
| ★★★ | **语义分页继续补**：图不与题注分家、列表项不跨页断行 | 已经做了「标题跟图走」，剩下两类是最常见的丑 |
| ★★★ | **`:::stat` / `:::quote` / `:::steps` 指令块** | 大数字页、金句页、步骤页是爆款卡片的三种基本句式，语法层就能表达，不用写 HTML |
| ★★☆ | **`typoforge watch`** | 改一行 Markdown 立刻出新图，日常效率翻倍，实现成本一天 |
| ★★☆ | **PDF 书签 + 元数据** | 长文导出后能导航，Playwright 已支持 `outline` |
| ★☆☆ | **字体子集化** | 收益大（体积砍 80%），但要做 cmap/glyf 重建，**成本被严重低估**，放在最后 |

---

## 十四、v0.9：内容指令块 —— 把最贵的那句话放大

### 14.1 立据原因（v0.8 自己列的清单，第一条）

v0.8 收官时按性价比排了一张表，★★★ 两项：语义分页补两处、指令块三件。指令块排第一的理由很直白：

> 一段正文里真正值钱的句子通常只有三句：一个数字、一句判断、一组步骤。它们和普通正文拿到同样的字号，是排版上最大的浪费。

Markdown 没有语法能表达"这句是重音"。写在段落里，`87%` 和"我们做得不错"字号一样；写成 `#` 二级标题，又会被当成章节结构。**缺的不是样式，是语义位。**

### 14.2 语法（三行，不用背）

````markdown
:::stat 87%          :::quote 保罗·兰德      :::steps 上线前的三步
读者只给第一屏三秒      设计是做减法……          1. 写标题
来源：n=1200                                   2. 删一半
:::                  :::                    :::
````

栅栏行携带「值」（数值 / 署名 / 步骤标题），块体是内容。收尾必须单独一行 `:::`。

### 14.3 契约

| 位置 | 契约 | 铁律 |
|---|---|---|
| `types.ts` | `BlockType += 'directive'`；`Directive { kind, value, label, note, items }` | 结构化字段进 IR，渲染层不解析字符串 |
| `parser.ts` | `:::kind payload` … `:::` → directive 块 | 解析期即校验；错误带行号 |
| `layout.ts` | `statMetrics / quoteMetrics / stepsMetrics` + `splitStat()` | **估算与实绘读同一组数字** |
| `renderer.ts` | `directiveCSS(slots…)` 按页按种类注入 | 没用到的块，一个字节都不多 |

数据流：

```
:::stat 87%           → parser：value=87% label=… note=…
  读者只给第一屏三秒      → layout：variant=stat，高度=statMetrics 逐项累加
  来源：n=1200          → renderer：<span class="stat-num">87</span><span class="stat-unit">%</span>
:::                    → 样式：本页有 stat 才注入 .stat-* 规则
```

### 14.4 三处「不做就废」的细节

1. **数字拆位**。`87%` 的 `%` 必须是正文号而不是标题号。`splitStat()` 用 `^([^\d]*[\d.,]*\d)(.*)$` 拆成数字段与单位段：`87%`→`87`/`%`，`2.4×`→`2.4`/`×`，`￥1,200`→`￥1,200`/`''`，`1200+`→`1200`/`+`。少这一号，大数字立刻变成廉价模板。
2. **序号由版式生成**。`:::steps` 里用户写的 `1.` 在解析期被剥掉，渲染用 CSS `counter(st,decimal-leading-zero)`。反过来，**公众号不吃计数器**，所以 wechat 适配器把序号写成真 `<span>` 元素 —— 同一份内容，两套实现，视觉一致。
3. **金句不留孤字**。`text-wrap: balance`：18 字的句子原本断成 "16 + 2"（末行一个"止"），现在断成 "10 + 8"。这是浏览器排版引擎给的便宜，不用自己算断行。

### 14.5 错误不静默（这一次专门较真）

指令块的失败模式比图片更阴险：**忘写收尾的 `:::`，后面半篇文章会被静默吞进这个块里**，卡片照常出，只是内容少了。所以解析期加了三道哨：

| 场景 | 报错 |
|---|---|
| 到文件末尾都没有 `:::` | `指令块未闭合：第 N 行 :::stat 没有收尾的 :::` |
| 块体里撞上标题 / 代码块 | `… 在第 M 行撞上了标题，八成是忘了写收尾的 :::` |
| 块体里撞上下一条指令 | `… 撞上了另一个指令块` |
| 未知指令 / 缺数值 / 缺说明句 / 空步骤 | 各自点名，并给出正确写法 |

写这份示例文档时，我自己连续三次漏写收尾 —— 这三道哨不是防御性编程，是被真事逼出来的。

### 14.6 纯增量（第四次守住这条线）

| 文档 | 状态 |
|---|---|
| `examples/demo.md`（纯文） | HTML 哈希 `167cf3337a8578f8` —— **与 v0.7 / v0.8 逐字节一致**（v1.0 起重定，见 §15.9） |
| `examples/chart-demo.md` | `1e1f566edfec33d4` —— 未变（v1.0 起重定为 `629270b0…`） |
| `examples/image-demo.md` | `268f12c07b91747c` —— 未变（v1.0 起重定为 `749af52a…`） |
| `examples/directive-demo.md`（新） | 6 页，双次 `fbfb7d373bfda1c4`（v1.0 起重定为 `4d45bce1…`） |

### 14.7 顺带的两个修正

1. **标题不再与代码块分家**：`buildPlan` 的「标题跟下一块走」预留原本只认图片/图表，现在加 `code-block` 与指令块。示例文档里"四、它们仍然只是 Markdown"原本孤零零挂在页底，修完跟着代码块一起换页。
2. **Studio 不用背语法**：源码区加「插入指令块…」下拉，模板从 `studio-options.ts` 的 `MD_SNIPPETS` 单一维护 —— 一是可被单测 `parseMarkdown` 验证（模板自己必须合法），二是避开模板字符串里反斜杠二次转义的坑（§12.3 的旧账）。同时补了一条**页面脚本语法哨兵**：把 HTTP 响应里的 `<script>` 交给 `vm.Script` 编译，白屏事故这类问题以后由测试挡。

### 14.8 验收

| 项 | 判据 | 结果 |
|---|---|---|
| 解析 | 三种指令各自成块，无标注也拿对变体 | 通过 |
| 拆位 | `87%` / `2.4×` / `￥1,200` / `三倍` / `1200+` | 通过 |
| 错误边界 | 未闭合×3 场景 / 未知指令 / 缺数值 / 缺说明 / 空步骤 | 通过 |
| 估算=实绘 | 实测 6 页全部 `est = real + 45px`（半格留白），无溢出 | 通过 |
| 排版 | `.stat-num/.stat-unit` / `<cite>` / `counter(st,…)` / `text-wrap:balance` | 通过 |
| 注入 | 每页只带本页出现种类的样式 | 通过 |
| 平台 | 公众号内联（序号为真元素）、X 与纯文本保留数值与署名 | 通过 |
| 回写 | 改说明句不丢数值与来源；改步骤条数后仍是指令块 | 通过 |
| 默认路径 | 三份旧示例哈希一字不变 | 通过 |
| 单测 | `npm test` | **66/66** |
| 端到端 | `scripts/verify.sh` 第 9 步：双次哈希 + 结构判据 + 未闭合硬失败 | 通过 |

### 14.9 还差什么

| 优先级 | 项 | 为什么值 |
|---|---|---|
| ★★★ | **分页剩两处**：图不与题注分家、列表项不跨页断行 | 上一版就欠着，仍是"最常见的丑" |
| ★★☆ | **`typoforge watch`** | 改一行立刻出新图，一天成本 |
| ★★☆ | **多数字并排**（`:::stats` 2–3 个数字一行） | 数据型卡片的高频句式，但要以"不破坏单个 stat 的排版"为前提 |
| ★★★ | **估算精度**：正文块 `est` 稳定比实绘高约 90px（≈ 每个块白送一整格），一屏两次误判就挤掉一页 | 这才是「页面空一半」的真凶；改它必然动分页基线，得单独一版并重定基线 |
| ★☆☆ | 字体子集化 | 收益大，cmap/glyf 重建，成本被严重低估 |

---

## 十五、v1.0：Markdown 内核重写 —— 地基是缺的

### 15.1 触发

一句话点醒了这一版：

> 你连 Markdown 本身的语言支持得都不是太好哎。

不服气，于是拿标准语法逐条打靶。23 条里坏了 17 条。**一个卖「Markdown → 卡片」的引擎，Markdown 只认一半**，前面几个版本一直在往楼上加装图表、图片、指令块，地基却没打。

### 15.2 体检报告（打靶原文）

| 语法 | v0.9 的实际行为 |
|---|---|
| `*斜体*` `_斜体_` | 原样印出来 |
| `***粗斜***` | `这是 <strong>*又粗又斜</strong>* 的字` |
| `~~删掉~~` | 原样印出来 |
| `[官网](https://a.com)` | `看 [官网](https://a.com) 和 <a href="b.com">` |
| `![图标](a.png)` | 原样印出来 |
| 表格 | `\| 指标 \| 数值 \|---\|---\|\| 留存 \| 87% \|`（粘成一行） |
| `+ 甲` | `+ 甲+ 乙`（认不出且粘连） |
| 嵌套列表 | 层级拍平 |
| 列表项续行 | `paragraph:"  接着写第二行- 下一项"`（吞掉下一项） |
| 任务列表 | `[ ] 待办,[x] 已做` |
| Setext 标题 | `paragraph:"一级标题==="` |
| `~~~` 代码块 | `~~~jsconst a=1;~~~` |
| 嵌套引用 | `外层 &gt; 内层` |
| 转义 `\*` | 原样印出来 |
| 行内代码含星号 | `<code><strong>not bold</strong></code>`（代码里还做强调） |
| 已有实体 | `AT&amp;amp;T`（二次转义） |
| 段落软换行（英文） | `helloworld` |

### 15.3 行内引擎：顺序就是正确性

新建 `src/inline.ts`。行内解析不是「一堆正则」，它有**严格的顺序依赖**，错一步就出隐性 bug：

| 步骤 | 为什么必须在那个位置 |
|---|---|
| ① 切出 code span | 必须最先，否则 `` `**x**` `` 会先被当成粗体 |
| ② autolink `<https://x>` | 必须在 HTML 转义**之前**，否则 `<` 已变成 `&lt;` |
| ③ 保护 `\*` 转义 | 必须在 code span **之后**，否则代码里的反斜杠会被当转义符 |
| ④ 转义 `& < >`（跳过已有实体） | `&(?!#?\d+;\|[a-zA-Z]\w{1,31};)` 负向断言，`AT&amp;T` 不被二次转义 |
| ⑤ 链接 / 行内图 | 必须在转义之后：`[文字](url)` 的方括号不受影响，但标签内容已安全 |
| ⑥ 强调 `***` → `**` → `*` → `~~` | 长的先匹配，否则 `***x***` 会被拆成 `<strong>*x</strong>*` |

两个具体坑：

- **`findClose()` 的起点**。找 `(...)` 的右括号时，若从 `(` 本身开始扫描，深度先加到 2，永远配不平 —— 链接全部失效。必须从 `(` 的**下一个字符**开始。
- **`_` 的词内规则**。`snake_case_name` 不能变斜体。用 `(^|[^\w])_…_(?!\w)` 卡边界，`foo__bar__baz` 同理。

### 15.4 块级：优先级表

主循环的顺序不是随心排的，按 CommonMark 的块级优先级：

```
围栏代码 → 指令块 → 缩进代码 → 图片块 → ATX 标题 → Setext 标题
→ 水平线 → 表格 → 引用 → 列表 → 段落
```

最容易踩的一处：**Setext 与水平线抢 `---`**。前面有段落行时它是下划线（`标题\n---` → h2），前面是空行时它才是分隔线。顺序放反，`标题\n---` 会被拆成「段落 + 分隔线」。

新增的结构：

| 能力 | 实现要点 |
|---|---|
| 表格 | 表头行 + 分隔行，**列数必须相等**才认（否则任何带竖线的段落都会变表格）；列数不齐时补齐，不退化成段落 |
| 嵌套列表 | `listTree: {text, depth, checked}[]`；缩进用栈判定层级，2 空格和 4 空格都认；`items` 保留扁平版兼容旧消费方 |
| 任务列表 | `- [ ]` / `- [x]` → `checked` |
| 列表续行 | 缩进 ≥2 且非列表标记 → 拼回上一项（中文直连、拉丁补空格） |
| 围栏 | ``` 与 ~~~ 都认，收尾长度不短于开启；**info string 整串保留**（`chart line` 的类型在第二个词里，只取第一段会把折线图静默降级成柱状图） |
| 引用 | 一次剥净 `>>` 层级；空行**与层级变化**都分段（「外层在说一件事」和「内层在补充另一件事」粘成一句就废了）；整段是列表则出列表 |

### 15.5 顺带发现的两个「从来没生效过」

1. **行内代码的样式选择器一次都没命中**。CSS 写 `code.inline`，而解析器输出裸 `<code>`；`safeHtml()` 里那条把 `&lt;code&gt;` 换回来的规则也是死代码（IR 里存的是真标签，不是转义文本）。
2. **防溢出重试从来没触发过**。判定用 `.content` 的 `scrollHeight` vs `clientHeight`，而 `.content` 有 `min-height`，内容再少 `scrollHeight` 也等于 `clientHeight` —— `if (h <= avail + 4) return` 永远成立。改用「最后一个 `.slot` 的底边 − content 顶边」量真实内容高。

### 15.6 分页校准：`pad` 用错了地方

估算里每个分支都在末尾 `+ pad`，而 `pad = token.space.cardPadding = 90`。那是**画布内边距**，不是块高。于是每个块白送 90px，一屏两次误判就挤掉一整页 —— v0.9 的 roadmap 里写的「页面空一半」真凶就是它。

| 修法 | 前后 |
|---|---|
| 各分支只算块自身高度，末尾统一 `+ slotGap`（28px） | prose `est 219 / real 129` → `est 157 / real 129+28` |
| 折行按**像素宽度**算（汉字 = 1 字号，拉丁 ≈ 0.55） | `Setext 标题` 不再被当成 9 个汉字宽、白多算一行 |
| `usable` 对齐 `.content` 的 `min-height` | `canvas - 2*padding - 130` |

效果（同样内容，页数）：

| 示例 | v0.9 | v1.0 |
|---|---|---|
| `chart-demo.md` | 7 | **5** |
| `directive-demo.md` | 6 | **4** |
| `image-demo.md` | 4 | **3** |

实测校准后（`est` 含 block 间距，`real` 不含）：

```
p1  est=1016  real=850 + 6×28 = 1018   ← 差 2px
p2  est= 937  real=770 + 6×28 =  938   ← 差 1px
```

### 15.7 跨页拆分：`splitBlock()`

整块不可拆时，放不下就整块换页，上一页底部留下四五百像素空白。

| 项 | 规则 |
|---|---|
| 谁可拆 | 列表（≥4 项）、表格（≥4 行）。图片/图表/指令块**不拆**——拆开就不成立了 |
| 切点 | 只落在**父项边界**：切在子项前面会让子项失去父项 |
| 最少 | 两边各留 ≥2 项（行），宁可不拆也不拆出碎片 |
| 序号续排 | 有序列表续页用 `counter-reset:n N`，**不是** HTML 的 `start` —— CSS 计数器不认它 |
| 表格续页 | 重复表头。没有表头的半个表格，读者不知道每列是什么 |

还有一个必须一起修的：`splitBlock` 第一版「切到只剩 1 项就直接 return null」，于是明明能退一步切 3 项的位置也放弃了。改成**从大往小试所有合法切点**。

### 15.8 标题不落页底

`reserve` 原本只对「标题 + 图/表/指令」预留，现在对所有块生效，上限 0.6 页（避免下一块本身就占满一页时，把标题推到前一页造成更大空洞）。

### 15.9 基线变更（这一版是**有意**动基线）

| 文档 | v0.9 | v1.0 | 变化原因 |
|---|---|---|---|
| `demo.md`（纯文） | `167cf3337a8578f8` | `d15bd88108a872ee` | 行内代码拿到 `class="inline"`（样式终于生效）+ 估算校准，仍 3 页 |
| `chart-demo.md` | `1e1f566edfec33d4` | `629270b08e57dbde` | 分页 7→5 |
| `image-demo.md` | `268f12c07b91747c` | `749af52a6e00a65a` | 分页 4→3 |
| `directive-demo.md` | `6c15e3c5ad85ebfe` | `4d45bce15e6dec92` | 分页 6→4 |
| `markdown-demo.md`（新） | — | `f7ce2f4072d658b5`（8 页） | 全语法示例 |

前六版一直守着「默认路径字节不变」，这一版主动破了。但破得有据：逐字 diff 确认 `demo.md` 的差异只有 `<code>` → `<code class="inline">` 一处，其余一字未动。**「字节不变」是防止无意破坏的手段，不是目的** —— 当它挡住的是真 bug 修复时，该让路，并且要留下 diff 证据。

### 15.10 验收

| 项 | 判据 | 结果 |
|---|---|---|
| 行内 | 强调 4 种 / 词内边界 / 代码优先 / 双反引号 / 链接 3 种 / 转义 / 实体 / 裸 HTML 转义 | 通过 |
| 块级 | ATX 6 级 / Setext / 水平线 6 种写法 / 围栏 3 种 / 缩进代码 / 表格 3 种边界 / 引用 3 种 / 列表 6 种 | 通过 |
| 跨页 | 按项拆 / 序号续排 / 不拆碎 / 表头重复 / 不丢项 | 通过 |
| 渲染 | 真 `<table>` / 嵌套 `<ol>` / ☑☐ / 样式按需注入 | 通过 |
| 平台 | 公众号内联表格与嵌套列表、纯文本按行列还原 | 通过 |
| 回写 | 列表层级与勾选不丢 / 表格按显示宽度重排（中文 2 列） | 通过 |
| 单测 | `npm test` | **104/104** |
| 端到端 | `scripts/verify.sh` 第 10 步 | **10/10** |

### 15.11 还差什么

| 优先级 | 项 | 说明 |
|---|---|---|
| ★★★ | **引用块里的表格 / 图片** | 现在会被拍平成文字，引用内递归需要子块结构 |
| ★★☆ | **定义式列表**（`术语` + 缩进定义） | 语法识别不难，难的是卡片上它该长什么样 |
| ★★☆ | **脚注 `[^1]`** | 同上 |
| ★☆☆ | 表格列宽按内容加权（现在等分） | 等分对「一列 2 字 + 一列 20 字」不友好 |
| ★☆☆ | 行内标记回写 | 编辑块后写回会丢 `**粗体**`，因为 `htmlToPlain` 把标记剥了 |
