# TypoForge（印造）

> 确定性、纯规则、离线可用的图文排版引擎 —— 一次创作，多端自适应出版。

**零 AI、零大模型、零 API Key。** 所有"智能"来自启发式规则与约束求解。同样输入永远同样输出，可版本控制、可 diff。

## 快速开始

```bash
pnpm install
pnpm build
pnpm demo        # 生成小红书卡片到 output/
```

产物示例：

```bash
node dist/cli.js render examples/demo.md --theme swiss --platform xhs -o output
node dist/cli.js check  examples/demo.md
node dist/cli.js themes
node dist/cli.js selftest
```

## 设计出发点

现有开源项目（md-poster / CardPress / mopai-cli / PostForge 等）本质都是「Markdown → HTML/CSS → 浏览器截图」，有三个天花板：模板固定、排版粗糙、各端割裂。

TypoForge 升维：不做模板工具，做**排版引擎 + 设计系统**。

## 架构

```
① 内容层   Parser：源文件 → ContentIR
② 理解层   Annotator：规则标注语义 / 密度 / 特征
③ 设计层   Tokens：主题解析 + 继承
④ 排版引擎 Layout：版式决策 → 约束求解 → 分页
⑤ 渲染层   Renderer：Playwright / SVG 直出
⑥ 分发层   Adapters：公众号 / 小红书 / X / PDF
```

核心四层（①②③④）纯函数、无 IO，层间只通过数据契约通信。详见 [施工图](./TypoForge-施工图.md)。

## 保证

- **零乱码**：思源 CJK 字体 + 真实字形度量
- **零溢出**：渲染后测量真实高度，超限自动降级重排，重试 6 次
- **零随机**：固定时间戳、确定性分页、无外部依赖

## 主题

JSON 格式，可继承。内置 `editorial`（书刊）与 `swiss`（国际主义）两套。

```bash
node dist/cli.js themes
```

## 状态

首版聚焦小红书 3:4 卡片。公众号内联 HTML / PDF 适配器的接口已预留，见施工图 Roadmap。

## 许可证

MIT
