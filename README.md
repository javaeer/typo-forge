# TypoForge（印造）

> 确定性、纯规则、离线可用的图文排版引擎 —— 一次创作，多端自适应出版。

**零 AI、零大模型、零 API Key。** 所有"智能"来自启发式规则与约束求解。同样输入永远同样输出，可版本控制、可 diff。

## 快速开始

```bash
pnpm install
pnpm build
pnpm demo        # 生成小红书卡片到 output/
pnpm studio      # 启动可视化编辑器 → http://localhost:4321
pnpm chart       # 图表引擎样稿出图 → out-chart/
```

一键自检（环境 → 编译 → 四平台双次渲染确定性，跨平台）：

```bash
bash scripts/verify.sh
```

**macOS 测试机**见 [macOS-测试指南.md](macOS-测试指南.md)：Playwright 浏览器缓存路径、思源 CJK 字体安装、确定性的跨机边界、`PLAYWRIGHT_CHROMIUM_PATH` 复用系统 Chrome，都写在里面。引擎已支持 macOS 平台自动发现 Chromium。

## 可视化 Studio

零构建的本地 Web 编辑器：左侧写 Markdown，右侧实时预览卡片，切换主题/平台，一键导出。

```bash
node dist/cli.js studio [--port 4321]
```

## CLI

```bash
typoforge render <file.md> --theme editorial --platform xhs -o output
typoforge check  <file.md>                    # 排版前体检
typoforge themes                              # 列出主题
typoforge selftest                            # 自检
typoforge mcp                                 # MCP Server (stdio)
typoforge theme export editorial -o theme.tfpkg
typoforge theme import theme.tfpkg
typoforge theme validate theme.tfpkg
typoforge brand list && typoforge plugins
typoforge chart check examples/chart-demo.md     # 只校验图表块
typoforge chart preview examples/chart-demo.md   # 输出图表 SVG
```

`--platform` 支持：`xhs`（小红书 3:4 卡片）、`wechat`（公众号内联 HTML）、`x`（X 推文串，按 CJK=2 计数自动拆分）、`pdf`（A4 矢量 PDF）。
`--brand <id>` 应用团队品牌覆盖层；`--plugins` 启用第三方规则插件（默认关闭以保证确定性）。

## 图表引擎（确定性 · 纯规则）

在 Markdown 里用 ` ```chart <类型> ` 写代码块，数据用 CSV（或 JSON）。图表是**一等公民 Block**，走完整六层流水线，与正文同源主题：

````markdown
```chart bar
title=季度活跃用户 unit=万
季度,活跃用户,新增用户
Q1,120,34
Q2,158,51
```
````

- **五种图表**：`bar` / `line` / `pie` / `timeline` / `stacked-bar`
- **数据真实**：逐值校验，非法数据明确报错（饼图负值、非数值、行数不匹配一律拒绝），引擎绝不插值改写
- **矢量直出**：SVG 纯函数生成，属性顺序固定、浮点统一格式化，无随机/无时间戳 → 同输入逐字节一致
- **主题同源**：配色从 `DesignToken.accent` 用黄金角派生，换主题柱子颜色跟着变
- **Nice Ticks**：Heckbert 1-2-5 算法，刻度落在 0/50/100 这类整数上；标签自动避让、中文宽度估算
- **四端通吃**：小红书/PDF 矢量随页、公众号内联 SVG、X 转成真实数据文字摘要

详见 [图表引擎施工图](./ChartEngine-施工图.md)。

## MCP Server

零依赖 stdio MCP 服务，暴露 `typoforge_render` / `typoforge_preview` / `typoforge_themes` / `typoforge_chart` 四个工具，供 Agent 直接调用。`typoforge_chart` 接受 CSV/JSON 数据，直接返回确定性 SVG。

```bash
node dist/cli.js mcp
```

## S4 生态

- **主题包**：`theme export/import/validate`，带 SHA-256 校验和，防篡改
- **品牌资产**：`brands/*.json`，覆盖强调色与页眉页脚，团队级复用
- **插件机制**：`plugins/*.js`，导出 `onAnnotate` / `onVariant` 即可扩展版式规则

## 设计出发点

现有开源项目（md-poster / CardPress / mopai-cli / PostForge 等）本质都是「Markdown → HTML/CSS → 浏览器截图」，有三个天花板：模板固定、排版粗糙、各端割裂。

TypoForge 升维：不做模板工具，做**排版引擎 + 设计系统**。

## 架构

```
① 内容层   Parser：源文件 → ContentIR
② 理解层   Annotator：规则标注语义 / 密度 / 特征
③ 设计层   Tokens：主题解析 + 继承
④ 排版引擎 Layout：版式决策 → 约束求解 → 分页
⑤ 渲染层   Renderer：Playwright / PDF
⑥ 分发层   Adapters：公众号 / 小红书 / X / PDF
⑦ 应用层   Studio：零构建 Web 编辑器
```

核心四层（①②③④）纯函数、无 IO，层间只通过数据契约通信。详见 [施工图](./TypoForge-施工图.md)。

## 保证

- **零乱码**：思源 CJK 字体 + 真实字形度量
- **零溢出**：渲染后测量真实高度，超限自动降级重排，重试 6 次
- **零随机**：固定时间戳、确定性分页、无外部依赖
- **自动发现浏览器**：优先环境变量 → Playwright 自带 → 扫描缓存目录，无需手动配置

## 主题

JSON 格式，可继承。内置 `editorial`（书刊宋体）与 `swiss`（国际主义无衬线）两套。

## Roadmap

- [x] S0 地基：ContentIR + 解析器
- [x] S1 闭环：小红书卡片出图
- [x] S2 多端：公众号 / X / PDF 适配器
- [x] S3 体验：可视化 Studio + 源码双向绑定
- [x] S4 生态：主题包 + 团队品牌资产 + 插件机制
- [x] C 图表引擎：五种确定性 SVG 图表，六层集成 + 四端适配

## 版本

当前 **v0.4.0** —— 从空仓库到确定性图文排版引擎，S0–S4 + 图表引擎全线收官。零 AI、零 API、离线可跑。

## 许可证

MIT
