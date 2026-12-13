# TypoForge 在 macOS 测试机上的测试指南

## 结论先行

能跑，而且只需三条命令。**真正要注意的不是"能不能装"，而是三件事**：浏览器发现路径、中文字体、以及"确定性"的边界。下面按这个顺序说清楚。

---

## 1. 前置环境

| 依赖 | 要求 | macOS 安装 |
|------|------|-----------|
| Node.js | ≥ 20（推荐 22） | `brew install node@22` |
| pnpm | 任意新版 | `corepack enable`（Node 自带）或 `npm i -g pnpm` |
| Chromium | Playwright 自动装 | `pnpm exec playwright install chromium` |
| 思源 CJK 字体 | 可选，推荐 | `brew install --cask font-noto-cjk font-noto-sans-mono-cjk-sc` |

> **字体不是可选项的"可选"**：不装也不会乱码（会 fallback 到苹方/系统字体），但字形度量不同，排版细节和产物哈希会和开发环境有差异。要对齐效果就装上。

---

## 2. 标准安装（推荐路径）

```bash
git clone https://github.com/javaeer/typo-forge.git
cd typo-forge

corepack enable                              # 启用 pnpm
pnpm install
pnpm exec playwright install chromium        # 装浏览器，这一步最耗时
pnpm build

pnpm test                                    # 自检
pnpm demo                                    # 小红书卡片 → output/
pnpm chart                                   # 图表卡片 → out-chart/
pnpm studio                                  # 可视化编辑器 → http://localhost:4321
```

**标准路径下不需要配置任何环境变量**——`playwright install` 会把浏览器装到 Playwright 期望的位置，引擎的自动发现逻辑第一跳就能命中。

---

## 3. 一键验证（最省事）

仓库里带了跨平台验证脚本，一条命令把环境、编译、自检、图表、四平台双次哈希全跑完：

```bash
bash scripts/verify.sh
```

它会自动处理 macOS 与 Linux 的 `sha256` 命令差异（`shasum -a 256` vs `sha256sum`），并检查字体情况。**看到 `=== 全部通过 ===` 就说明这台测试机 OK。**

---

## 4. 复用系统已有的 Chrome（不想下载 Playwright 浏览器）

如果测试机上已经装了 Google Chrome，可以跳过 `playwright install`，直接指路径：

```bash
export PLAYWRIGHT_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
pnpm build
node dist/cli.js render examples/chart-demo.md --platform xhs -o output
```

> 路径含空格，**必须加引号**。这个环境变量是发现逻辑的最高优先级，指向任意 Chromium/Chrome 可执行文件即可。

引擎的浏览器发现顺序（v0.4 已跨平台）：

1. `PLAYWRIGHT_CHROMIUM_PATH` 环境变量
2. Playwright 自带（`chromium.executablePath()`）
3. 缓存目录扫描 —— Linux `~/.cache/ms-playwright`，macOS `~/Library/Caches/ms-playwright`

第三步就是这次修的真 bug：原实现只扫 Linux 路径和 `-linux64` 目录名，macOS 上版本错配时会找不到浏览器；现在按平台分别扫描 `chrome-headless-shell-mac-{arm64,x64}` 和 `chrome-mac/Chromium.app`。

---

## 5. 确定性的边界（务必理解，否则会误判为 bug）

| 产物 | 同机两次 | 跨机器（Linux ↔ macOS） | 原因 |
|------|---------|------------------------|------|
| `chart preview` 的 SVG | 一致 | **一致** | 纯字符串拼接，自带中文宽度模型，不经字体渲染 |
| PNG / PDF | 一致 | **可能不同** | 浏览器截图依赖字体文件与渲染引擎 |
| manifest.json | 一致 | 一致 | 固定时间戳、相对路径 |

**所以**：要验证引擎确定性，用同一台机器渲染两次比哈希（`verify.sh` 就是这么做的）；不要拿 macOS 的 PNG 和 Linux 的 PNG 比哈希然后说"确定性坏了"。SVG 才是跨机器可比的证据。

---

## 6. 常见问题排查

| 现象 | 原因 | 解法 |
|------|------|------|
| `Executable doesn't exist at ...chromium-XXXX` | 装的版本与 Playwright 期望不符 | `pnpm exec playwright install chromium`，或用环境变量指系统 Chrome |
| 中文显示为方块/豆腐块 | 系统无 CJK 字体 | 装思源 CJK（见第 1 节）；macOS 默认苹方不会乱码但度量不同 |
| `pnpm: command not found` | corepack 未启用 | `corepack enable && corepack prepare pnpm@latest --activate` |
| 图表柱子/扇区颜色异常 | 主题 token 与字体无关，是缓存旧产物 | 删 `output/` 重渲染，确认已 `pnpm build` |
| 哈希与另一个平台不同 | 见第 5 节 | 属于预期，改用 SVG 或同机双次比 |

---

## 7. Studio 交互测试清单

启动 `pnpm studio` 后，在浏览器里逐项确认：

- [ ] 左侧写 Markdown，右侧卡片 500ms 内自动刷新
- [ ] 中间"块大纲"列出所有块（含 `chart` 类型标签），点击可定位源码
- [ ] 在块大纲里改文字并写回，源码对应块被精确替换、其他块不变
- [ ] 切换主题（editorial / swiss），卡片与图表配色同步变化
- [ ] 切换平台，导出按钮产出对应文件
- [ ] 写一段 ` ```chart bar ` 代码块，右侧立刻出柱状图
