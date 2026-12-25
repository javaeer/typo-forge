# TypoForge（印造）

> 确定性、纯规则、离线可用的图文排版引擎 —— 一次创作，多端自适应出版。

**零 AI、零大模型、零 API Key。** 所有"智能"来自启发式规则与专用于排版的决策逻辑（规则式高度估算 + 顺序分页 + 浏览器实测防溢出，不是通用约束求解器）。同样输入永远同样输出，可版本控制、可 diff。

当前 **v3.0.0** —— 修复「图片块用不了」：静态资源本就打在包里（`app.asar` 逐项校验），但 Studio 的图片解析与白名单只认工作根，模板/示例里的 `./assets/*.svg` 一到运行时就被拒。现在包内置的 `templates/`、`examples/`、`assets/` 作为**只读兜底根**参与解析（用户同名文件仍优先，越界仍拒绝），图片块表单新增「图片路径 + 选择图片 + 缩略图」，插入菜单的图片块改用内置占位图而不是坏路径。保留 v2.7.0 块级表单与文档属性、v2.6.0 的 16 张场景模板与 6 种装裱帧；默认路径逐字节不变。

## 快速开始

**桌面版（v2.0，推荐给普通使用者）**

到 [Releases](https://github.com/javaeer/typo-forge/releases) 下载对应安装包：

| 平台 | 文件 | 最低系统要求 | 说明 |
|---|---|---|---|
| macOS 12+ | `TypoForge-<版本>-<arch>.dmg` / `.zip`（arm64 + x64） | **macOS 12 Monterey**（实机验证 14） | 首次打开需右键 →「打开」（未做代码签名） |
| macOS 10.15–11 | `TypoForge-Legacy-<版本>-x64.dmg` | **macOS 10.15 Catalina** | 老系统专用包，见下 |
| Windows | `.exe`（NSIS 安装版 / portable 免安装） | **Windows 10 (1809)+** | 未签名，SmartScreen 会拦一次，选「仍要运行」 |
| Linux | `.AppImage` / `.deb` | **glibc 2.31+**（Ubuntu 20.04+） | AppImage 记得 `chmod +x` |

> **macOS 10.15 / 11 请下 `Legacy` 包。** 主包内 `Info.plist` 写着 `LSMinimumSystemVersion = 12.0`，
> 10.15 上双击会被系统直接拒绝；Legacy 包把 Electron 钉在 32.3.3（Chromium 128）——
> 那是最后一个支持 10.15 的大版本，33 起要求 macOS 11、44 起要求 13。
> 代价是 Chromium 停在 128，界面与渲染都比主包旧一代；能力上无差别（排版引擎不依赖浏览器新特性）。
> 完整矩阵与验证方法见 [docs/低版本兼容.md](docs/低版本兼容.md)。

双击即用，不需要装 Node。首次出图需联网准备渲染引擎（约 150MB，只需一次），之后完全离线——引擎不联网、不调 API、不上传任何内容。

**桌面版自动更新**（v2.1 起）：启动时后台检查 GitHub Releases，各平台行为不同：

| 平台 | 行为 |
|---|---|
| Windows | 发现新版自动下载，弹窗问「现在重启 / 稍后」，选重启即完成安装 |
| macOS 12+ / Linux | 发现新版弹窗提示，点「前往下载」打开 Release 页手动覆盖（包未签名 / 平台无自更新协议，无法静默安装） |
| Legacy（10.15 专用包） | **永不检查更新** —— 自动升到主包 Electron 38 后，10.15 会直接打不开 |

更新检查失败或离线时静默跳过，不影响正常使用。排版引擎本身不联网。

**为什么 macOS 不是静默更新**（v2.1 决策记录）：electron-builder 官方文档明确写着
> macOS 应用程序必须签名才能使自动更新工作。

本项目**刻意不申请代码签名证书**，所以 macOS 的 `autoUpdater` 就算检出新版也装不上——
改成弹窗引导到 Release 页手动覆盖。这是主动取舍，不是遗漏。代价与出路：

| 平台 | 不签名的代价 | 签名后能得到 |
|---|---|---|
| macOS | 自动更新退化为手动；首次打开需右键「打开」 | 真正静默更新 + 双击即开（需 Apple Developer $99/年 + Developer ID 证书 + 公证） |
| Windows | SmartScreen 首次拦一次，选「仍要运行」 | 消除警告（OV 证书 ¥1200–3500/年；EV ¥2800–6500/年可立即获信任） |
| Linux | 无影响 | 无签名机制，本来就只能手动覆盖 |

愿意承担年费与证书主体后，签名管线是现成的（electron-builder 原生支持，CI 里配 secrets 即可）；
届时把 `decideUpdatePolicy` 里 macOS 的 `autoInstall` 打开即可，无需改架构。在那之前，
上面的引导页方案就是 macOS 上不签名时能做的最好结果。

文稿目录默认落在系统的 `文稿/TypoForge`（Windows 为 `文档/TypoForge`），导出的 PNG 直接存在那儿。

**在桌面版里打开一个 Markdown 文件**：点「打开 MD」选中它就行，正文里写 `![题注](./配图.png)`
会自动加载**这个文件所在目录**的图，不用先把图片上传到 Studio。桌面版经内置桥拿得到文件的
真实磁盘路径，所以目录信息不会丢。

浏览器版做不到这件事——Web 的文件选择器只给文件名，`File.path` 早已废弃。
在浏览器里遇到「找不到图片」，请改用桌面版，或直接用 CLI：

```bash
typoforge render 路径/文章.md --platform xhs
```

**命令行（会 Node 的话）**

```bash
npm i -g typoforge
typoforge studio      # 自动打开浏览器，直接写、直接出图
```

命令行版本与浏览器界面**不需要 Electron**，也不会有桌面版那 100MB 的运行时。
装完第一次出图时，如果本机没有渲染引擎，才会**自动下载 Chromium**（约 150MB，只需一次）。不想自动下载可以先用系统 Chrome：

```bash
export PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome
```

**环境要求**

| 用途 | 需要什么 |
|---|---|
| 命令行 / 浏览器界面 | Node **≥ 20**（20.0 即可，不依赖 20.11 才有的 API）+ 一个 Chromium（自动下载，或用系统已有的） |
| 桌面版 | 什么都不用装，双击安装包。系统下限见上表 |
| 从源码打包 | Node ≥ 20 + pnpm ≥ 10 + Electron 二进制（`pnpm setup:electron`） |

> **机器只能停在 macOS 10.15 / 11 的话**，有三条路，按省事程度排：
>
> 1. **装 Legacy 桌面版**（`TypoForge-Legacy-*.dmg`）—— 双击即用，跟主包一样。
> 2. **纯浏览器界面**，不装桌面版：
>
> ```bash
> npm i -g typoforge
> typoforge doctor    # 先确认「渲染引擎」是 ✓
> typoforge studio
> ```
>
> 3. **浏览器界面 + 网页版导出**：界面开会话，导出仍要一个 Chromium。
>    系统里已装的 Chrome 会被自动发现（Chrome 128 是最后一个支持 10.15 的版本，
>    129 起要求 macOS 11），也可以显式指定：
>
> ```bash
> export PLAYWRIGHT_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
> ```
>
> 旧版 playwright 自带的 Chromium 在老系统上可能**装得上但加载不了**（Chromium 141 要 macOS 14+）——
> 这种情况下 TypoForge 会自动改用系统 Chrome 并打印一行提示，而不是报错退出。

拿到新机器不确定能不能用，先体检：

```bash
typoforge doctor
```

```
TypoForge 环境体检

  ✓ Node.js    22.22.3
  ✓ 渲染引擎   /root/.cache/ms-playwright/chromium_headless_shell-1248/...
  ✓ 中文字体   241 族，其中中文 16 族
  ✓ 主题       设计模板 9 套
  ✓ 渲染通路   1 页测试图已生成
```

**从源码开发**

```bash
pnpm install     # 几秒，纯 JS 依赖
pnpm build
pnpm demo        # 生成小红书卡片到 output/
pnpm demo:all    # 全能力样张（文字/语法/图片/图表/指令块）→ output-all/
pnpm studio      # 启动可视化编辑器 → http://localhost:4321
pnpm chart       # 图表引擎样稿出图 → out-chart/
```

> **`pnpm install` 不下载 Electron。** CLI 与 Studio 走系统浏览器，不需要那 100MB 的
> 桌面运行时 —— 把它塞进默认安装里，等于让只想出图的人先等一个用不上的下载
> （国内经常 `ECONNRESET`，卡六分钟然后整个 install 判失败）。
> 要桌面版或打包时才补：
>
> ```bash
> pnpm setup:electron   # 默认走 npmmirror 镜像，失败自动换源重试
> pnpm electron         # 以桌面应用方式打开同一个 Studio（不打包）
> pnpm dist             # 打包当前平台的安装包 → release/
> ```

`setup:electron` 可以随时重跑：已经就绪会直接返回，缺了才下载。

`studio` 的端口被占用时会自动顺延（4321 → 4322 …），并打印实际地址。加 `--no-open` 可阻止自动打开浏览器。

一键自检（16 步：环境 → 编译 + 全量单测 → 四平台双次哈希 → 图片/指令块/全语法 → 字体自包含 → 回写保真 → 跨平台基线）：

```bash
bash scripts/verify.sh
```

只验基线（不需要重跑全流程，秒级）：

```bash
pnpm baseline          # 比对页数 + 结构哈希
pnpm baseline:write    # 有意重定基线时用（会改 tests/baseline-v2.txt）
```

**macOS 测试机**见 [docs/macOS-测试指南.md](docs/macOS-测试指南.md)：Playwright 浏览器缓存路径、思源 CJK 字体安装、确定性的跨机边界、`PLAYWRIGHT_CHROMIUM_PATH` 复用系统 Chrome，都写在里面。引擎已支持 macOS 平台自动发现 Chromium。

## 文档

| 文档 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：安装、CLI、参数台、Markdown 语法、平台适配 |
| [docs/规划-v1.1-v2.0.md](docs/规划-v1.1-v2.0.md) | **目标定义**：v1.1→v2.0 每个版本一条硬验收、四条永远不做的边界、三条不变量 |
| [docs/施工图-v2.md](docs/施工图-v2.md) | **实施方案**：分发自举 · 字体内嵌（子集化实测 125:1）· 引用内子块递归 · 三模式界面 · 块编辑器 |
| [docs/施工图.md](docs/施工图.md) | **施工图合订本**：立项总纲 · 图表引擎 · 设计系统（含 v0.5→v1.0），决策依据、关键算法与验收记录 |
| [docs/macOS-测试指南.md](docs/macOS-测试指南.md) | macOS 测试机环境、CJK 字体、确定性边界、Studio 交互清单 |
| [docs/低版本兼容.md](docs/低版本兼容.md) | **老系统**：三层卡点拆解、Chromium 128 同代方案、Legacy 包构建与 CI 断言 |
| [examples/all.md](examples/all.md) | **全能力样张**：一份文件装下五个部分（基础排版 · Markdown 全语法 · 图片块 · 图表引擎 · 内容指令块），`pnpm demo:all` 一次出 22 页 |
| [examples/](examples/) | 各能力专项样稿，同时是验收夹具：`demo`（纯文本基线）`markdown-demo` `chart-demo` `image-demo` `directive-demo` |
| [deliverables/](deliverables/) | 各版本效果实拍（`archive/` 为 v0.3–v0.4 历史截图） |

## 可视化 Studio（参数台：所有能力都收进下拉框）

零构建的本地 Web 编辑器：左边写 Markdown，中间块大纲，右边实时预览，最右一列是**参数台**。CLI 能做的，面板上都能点；面板上点的，都能还原成一条 CLI 命令。

```bash
node dist/cli.js studio [--port 4321]     # → http://localhost:4321
```

| 参数台区块 | 能控什么 | 对应 CLI |
|---|---|---|
| **画幅** | 14 种比例（竖/横/方/纸张开本/超宽）+ 任意像素精确尺寸 | `--ratio` `--size` |
| **纸张** | 8 类纹理 + 格宽/角度/透明度/纹理色/渐变两端/图片上传与铺法 | `--paper kind:k=v,...` |
| **配色** | 六个色槽取色器（强调/背景/正文/次要/卡片面/描边）+ 回填主题色 | `--accent` `--bg` `--fg` `--muted` `--surface` `--border` |
| **字体** | 宿主机字体枚举下拉（中文优先）+ 等宽字体 + 上传字体文件内嵌 + 全局字号滑块（60%–200%） | `--font` `--mono` `--font-file` `--font-scale` |
| **各级字号** | 30 个生成物部件（标题/正文/引用/代码/表格/题注/页眉页脚/指令块/定义列表等）各自独立指定 px，留空跟随主题 | `--font-size 部件=px` |
| **版式** | 5 种原型 × 5 档密度，运行时换骨架与呼吸感 | `--archetype` `--density` |
| **页眉页脚** | 页眉 / 封面标识 / 页脚 / 页码 / 页脚编号 / 徽标 / 上一章 / 下一章八项，各自「跟随 / 移除 / 自定义」，跟随态直接显示生效值与来源（文档绑定或主题默认）；页码模板支持 `{n}` `{total}` 占位，编号支持 `{n}` | `--header` `--cover-kicker` `--footer` `--page-number` `--page-code` `--badge` `--prev` `--next` |
| **文档属性** | frontmatter 9 个已知键（title/date/badge/series/chapter/season/footer/prev/next）+ 自定义字段，表单写回 YAML 头部；留空即删键 | 直接写文件头部 `---` 块 |
| 主题 / 平台 / 品牌 | 主题下拉、16 平台、品牌资产 | `--theme` `--platform` `--brand` |

**文件进出都走同一套链路**：左侧「打开 .md」按钮、整页拖入 .md、`Ctrl/⌘ + O` 三个入口都能载入本地 Markdown。文件会同时存进 `.studio/uploads/`，所以「等价命令」里的输入路径是真的能跑的那条（而不是假装有个 `studio.md`）。

另外四件事让 Studio 不只是「预览器」：

- **等价命令**：右下角实时显示当前配置的 CLI 命令，一键复制，带去批量跑结果逐字节一致。
- **深链**：所有配置压进 URL `#`，刷新、收藏、发给同事都能完整还原（顶部「链接」一键复制）。
- **导出即下载**：每个产物单独链接 + 「全部打包 .zip」（零依赖 ZIP，固定 1980-01-01 时间戳，包本身也确定）。
- **另存为主题**：把当前覆盖烘焙成 `themes/<id>.json`（字体 base64 不入库），随后 `--theme <id>` 直接引用。

预览卡片按画幅自适应：竖版给宽度，横版给到 620px，改了参数立刻重排；块大纲点一下就能改文字并写回源码（双向绑定）。

### 块级表单：自造语法不用手写（v2.7）

产品自造的语法（图片装裱 `{frame=...}`、指令块 `:::stat / :::quote / :::steps`、图表 `chart` 的 CSV/JSON、frontmatter YAML）**都收进了表单**——点块大纲里的块，右侧「编辑块」按类型给出控件：

| 块 | 表单能改什么 |
|---|---|
| 图片 | 题注 + 装裱帧 / 纸底色 / 外边框 / 阴影 / 边框宽 / 圆角 / 内衬 / 倾斜 |
| 大数字 / 金句 / 步骤 | 数值·说明·来源 / 署名·引文 / 标题·步骤（每行一步） |
| 图表 | 类型 + 标题·单位·排序·横向·标数值 + 数据网格（增删行列） |
| 表格 | 表头 / 列对齐 / 数据网格（增删行列） |
| 定义列表 / 脚注 | 术语·定义 / 编号·注文 |

表单是源码的投影：改完点「写回源码」，服务端 `renderFormSource` 生成标准 Markdown 只替换该块的行区间；手改源码后表单自动回读。纯文本块（段落/标题/列表/引用/代码）仍用原文本框，行内标记（`**加粗**`）不会被洗掉。

工具条「插入块」也从 3 个指令块扩到 17 种（文本 / 结构 / 指令块 / 扩展四组），表格可选行列（8×8 网格）；插入前后自动补空行，不会和邻块粘成一段。

**守门测试**（`tests/v270-syntax-forms.test.mjs`）：每种自造语法必须有表单、表单往返结构等价、非法输入中文报错、写回不毁源码、默认路径零字节变化。以后新增任何自造语法，不同时提供表单入口就过不了测试。

### 三模式（v1.3）：同一个界面，三种密度

右上角「模式」下拉，一个类名切换，不重渲染、不丢内容：

| 模式 | 看得见什么 | 给谁 |
|---|---|---|
| **快**（默认） | 模板卡片 4 + 主题下拉 + 导出，共 6 个交互点 | 第一次用的人 |
| **细** | 全部 66 个控件 | 要调参数的 |
| **源** | 隐藏预览，编辑区全宽 | 直接改 md 的 |

### 首屏不是空白

打开就是一份成品（16 张模板，按工作汇报 / 知识内容 / 营销展示 / 生活手账四组排开），点卡片直接换成自己的内容。模板都在 `templates/`，`verify.sh` 第 12 步逐个 `check` 通过才允许发布——模板坏掉等于新用户第一次打开就看见报错。

### 块编辑（v1.4）

预览里每个块 hover 出工具条：**改 / 型 / 插 / ↑ / ✕**。

- **改**：改文字，`**加粗**`、`[链接](url)`、`` `代码` `` 原样保留（不是"看起来还在"，是 token 级 diff 只动该动的字符）
- **型**：段落 ↔ 标题 ↔ 引用 ↔ 列表互转（表格和代码块不提供，拍平是纯破坏）
- **插**：17 种块片段，插在当前块之后
- **↑ / ✕**：换序 / 删除
- **撤销**：`Ctrl/⌘ + Z`，20 步，撤销的是 md 字符串快照

所有操作最终都是**对 md 的一次区间替换**——引擎仍然只吃 md，确定性零成本。跨标记编辑（比如把加粗文字拖进链接里）无法用文本 diff 表达，此时降级为整块重写**并弹提示**，不静默毁格式。

### 富文本粘贴（v1.4）

从 Word / 飞书 / 网页复制，粘进编辑区自动转 Markdown：标题、加粗斜体、链接、有序无序嵌套列表、表格、图片、任务列表都认。转换器是纯字符串实现（正则 + 平衡匹配，不用 `DOMParser`），服务端一份代码注入前端，两边行为一致。

右上角「参数台」是收起/展开开关：收起后预览区吃满剩余宽度（列模板按 1320 / 1040 两个断点分别定义，不会被挤成窄条），状态记在 URL 里，刷新和分享都保持；`Ctrl/⌘ + .` 同效。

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
typoforge platforms                              # 列出 16 个注册平台
typoforge theme factory --hue 210 --archetype swiss --density relaxed
typoforge chart check examples/chart-demo.md     # 只校验图表块
typoforge chart preview examples/chart-demo.md   # 输出图表 SVG
typoforge fonts [--cjk]                          # 列出宿主机可用字体
typoforge paper                                  # 列出纸张类型
typoforge build examples -o output               # 目录批量渲染
```

`--platform` 支持 16 个注册平台：`xhs`/`wechat`/`x`/`pdf`/`md`/`html` 六个完整适配，以及 `weibo`/`zhihu`/`juejin`/`toutiao`/`csdn`/`bilibili`/`linkedin`/`telegram`/`xhs-text`/`threads` 十个通用适配。`--brand <id>` 应用团队品牌覆盖层；`--plugins` 启用第三方规则插件（默认关闭以保证确定性）。

内置 6 个品牌示例（`brands/*.json`），只覆盖强调色与页眉页脚，`extends` 指定底主题：

| 品牌 | 身份 | 底主题 |
|---|---|---|
| `acme` | ACME 科技 | `editorial` |
| `nova` | NOVA 周刊（媒体） | `magazine` |
| `lingua` | Lingua 语言实验室（教育） | `brief` |
| `ledger` | Ledger 财务简报（金融） | `brief` |
| `pulse` | Pulse 循证健康 | `warm` |
| `forge` | Forge 工程周报（开发者） | `dark` |

## 画幅 · 纸张 · 字体 · 配色（命令行直接控）

不用改主题 JSON，四个维度全部运行时覆盖。

### 横竖屏自由控

```bash
typoforge render post.md --ratio 4:3          # 横版 1080×810
typoforge render post.md --ratio 9:16         # 竖版长图 1080×1920
typoforge render post.md --ratio 1:1          # 方图 1080×1080
typoforge render post.md --ratio a4           # 210:297 印刷比例
typoforge render post.md --size 2560x1440     # 精确像素
```

共 14 种比例：`3:4` `4:5` `2:3` `9:16`（竖）· `1:1`（方）· `4:3` `3:2` `5:4` `16:9`（横）· `21:9`（超宽）· `a4` `a4l` `a5` `b5`（纸张开本），另保留 `portrait` `landscape` `square` 别名。画幅变化时字号与留白按画布面积温和缩放（3:4 默认画幅倍率为 1，零影响），分页随之重算，页眉页脚跟着安全区收进（不会压住正文）。PDF 平台也会按所选画幅出页，而不是一律 A4。

### 版式直切（换骨架，不用换主题）

```bash
typoforge render post.md --archetype swiss --density compact
```

原型：`editorial`（粗左线）`swiss`（12 栏 + 数字封面）`minimal`（无页眉页脚）`bold`（下划线标题）`brutalist`（切角 + 侧栏页码）；密度：`compact` `normal` `relaxed` `spacious` `airy`。原型改的是 DOM 装饰结构（不是换色），密度改的是行高 / 段距 / 字阶 / 内边距 —— 只给密度也会真的变，不会出现「下拉框点了没反应」。

### 全局字号（只调字，不动留白与行高）

```bash
typoforge render post.md --font-scale 1.2      # 所有文字放大 20%
typoforge render post.md --font-scale 0.85     # 缩小到 85%
```

`--font-scale` 取 `0.6..2.0`（默认 1，不传即逐字节不变）。它一次缩放整条字阶 —— 标题、正文、页眉页脚、页码、徽标、表格、指令块、脚注、代码块、题注全部同步，且保持字阶比例不塌；留白与行高不动，分页按新字号自动重算。估算与实绘共用同一份 `token.type.scale`，所见即所得。Studio 参数台「字体」区块的字号滑块（60%–200%）与它一一对应，等价命令里会带上 `--font-scale`。

想只调某个部分、其它不动，用 `--font-size 部件=px`（可重复或逗号分隔，8–200px，优先级高于 `--font-scale`）：

```bash
typoforge render post.md --font-size body=36 --font-size table=24
typoforge render post.md --font-size "body=36,h1=72,chrome=20"
```

30 个可独立控制的部件：`coverTitle` `coverNumber` `h1` `h2` `kicker`（标题）· `body` `quote` `inlineCode` `nestedList` `callout` `code`（正文）· `caption` `chrome` `nav` `badge` `footnote` `footnoteTitle`（辅助）· `table` `tableHead`（表格）· `statNum` `statUnit` `statLabel` `statNote` `quoteHero` `quoteCite` `stepsTitle` `stepsBody` `stepsMarker`（指令块）· `defTerm` `defBody`（定义列表）。Studio 参数台「各级字号」折叠区逐个列出，输入框留空即跟随主题，填 px 即单独覆盖。所有部件字号都由同一张 `typeSizes()` 表派生，估算高度与实绘 CSS 同源，改任一处分页都会跟着重算。

### 页眉页脚与封面标识（可移除、可自定义）

页眉、封面小标题（默认 `FEATURE / 专题`）、页脚、页码、页脚编号五项都能单独改或去掉，**包括页码与 `TF·01` 编号**——客户嫌它们碍眼就能一起清掉：

```bash
typoforge render post.md --header 'ACME / 内部' --footer '仅供内部传阅'   # 自定义文案
typoforge render post.md --header '' --cover-kicker '' --footer '' --page-number '' --page-code ''  # 五项全移除
typoforge render post.md --page-number '第 {n}/{total} 页' --page-code 'P{n}'  # 页码/编号自定义模板
```

每项都是三态：不传 = 跟随主题（默认输出逐字节不变）；传空字符串 `''` = 移除该段；传其它值 = 自定义。页码模板里 `{n}` 是当前页、`{total}` 是总页数；编号模板里 `{n}` 是当前页。Studio 参数台里对应五个下拉，选中「自定义」后直接填文本框即可（选自定义后输入框保持可用，不会跳回移除）。品牌资产 `brands/*.json` 的 `brandLine` / `footerLine` 同样支持空字符串移除。

**文档 frontmatter 也可驱动这些槽位**（v2.4.0 起）：文档首行 `---` 到下一个 `---` 之间写 `key: value`，即可自动绑定版式——`badge` → 封面标识、`series` + `chapter` + `season` → 页眉、`footer` → 页脚左侧文案、`prev` / `next` → 章节导航。文案里可写模板变量 `{title}` 及任意 frontmatter 键（如 `{series}`、`{date}`，`date` 需在 frontmatter 提供），未定义键在 `check` 中报 `FM-003`。优先级固定为 **命令行/参数台显式覆盖 > frontmatter > 主题默认**，默认路径逐字节不变：

```bash
---
title: "初新：人和牲口一起迎喜神"
series: "会宁人的年"
chapter: "第七章"
season: "正月初一上午"
badge: "会宁人的年 · 第七章"
footer: "会宁人的年 · 第七期"
prev: "第六章 · 禁忌"
next: "第八章 · 接灶神与折箩"
---
```

**段内换行规则（v2.4.2）**：普通软换行仍按语言拼接（中文直连、拉丁补空格）；行尾两个空格或 `\` 是硬换行；此外，**一行以完整的 `**…**` 加粗片段开头，或上一行整体就是 `**…**` 时，源码换行就是视觉换行（`<br>`）**——所以「`**时令条**：…` / `**章眉**：…`」这类一行一个的 run-in 标签不会再粘成一段，引用块里同样生效。

### 纸张与背景

```bash
typoforge paper                                                # 列出全部类型

typoforge render post.md --paper grid:size=36,color=#e0dcd4    # 方格纸
typoforge render post.md --paper dots:size=28                  # 点阵纸
typoforge render post.md --paper lines:size=36,angle=0         # 横线纸
typoforge render post.md --paper linen:size=8                  # 布纹纸
typoforge render post.md --paper gradient:angle=135,from=#fff,to=#eee
typoforge render post.md --paper noise:size=48,opacity=.4       # 噪点纸
typoforge render post.md --paper image:file=./bg.png,fit=cover  # 图片背景
```

全部纹理由代码确定性生成（噪点用固定种子 LCG 点阵，不用浏览器 `feTurbulence`），图片走 base64 内嵌 → 离线可跑、无外部请求、同输入同字节。通用参数：`color=` `opacity=` `size=` `angle=` `blend=`。

### 配色直选

```bash
typoforge render post.md --accent "#1E6F9F"
typoforge render post.md --bg "#FAF7F0" --fg "#1A1A1A" --muted "#8A8578"
typoforge render post.md --surface "#F0EDE6" --border "#D8D3C8"
```

改 `--accent` 会**同步重算图表色板**（保持图表与正文同源），不会出现"正文换了颜色、图表还是旧配色"的割裂。

### 字体：内置子集随包走（v1.2）

出图用的字不是系统字体，是包里自带的 **5 个字面子集**（7,564 字，8.8 MB）：

| 字面 | 来源 | 大小 |
| --- | --- | --- |
| `Noto Serif CJK SC` 400 / 700 | Noto Serif CJK | 2.43 / 2.54 MB |
| `Noto Sans CJK SC` 400 / 700 | Noto Sans CJK | 1.86 / 1.91 MB |
| `TypoForge Mono` 400 | Noto Sans Mono（拉丁） | 0.02 MB |

**为什么这么做**：同一个 Markdown 在 A 机器和 B 机器上要出同一张图。以前字形来自系统字体，装没装思源、版本差一点，折行就变、分页就变 —— 这是"确定性"最里面的一道裂缝。

**怎么做到的（不增加安装体积以外任何代价）**：

- 子集在**构建期**用 `pyftsubset` 裁好，提交进 `assets/fonts/`，随 npm 包分发 —— 用户机器不需要 python、不需要下载、不需要联网
- 运行时用 Playwright 的 `page.route` 把字体字节喂给 Chromium，**字体不进 HTML**，单页只多 5 条 `@font-face` 规则（约 600 字节）
- 粗体单独子集：只嵌 Regular 时浏览器会合成 faux bold，各浏览器的描边算法不同，跨平台一致性直接崩

**唯一可信的验收**（`scripts/verify.sh` 第 12 步自动跑）：屏蔽系统全部 CJK 字体后重跑同一份文档，8 页 PNG **逐字节不变**。

```bash
bash scripts/verify.sh            # 含这一步
typoforge fonts                   # 看内置子集与覆盖字数
typoforge check post.md           # 报告"缺字"：字符不在子集里会点名，不静默回落
node -e "console.log(require('./dist/design/subsets').missingChars(require('./dist/parser').parseMarkdown('生僻字：龘').blocks).chars)"
```

**已知边界**（都会发声，不静默）：

- GB2312 之外的生僻字（人名、古字）会回落到系统字体，`check` 会列出具体字符
- `<img>` 里的 SVG 若含 `<text>`，用不到内嵌字体 —— 渲染时告警，要求转轮廓或用 PNG
- `--platform html` 的产物会把 4 个中文字面 base64 内嵌（12 MB 左右）：那是要交给别人的文件，字体必须在文件里；公众号平台不内嵌（微信编辑器会剥掉 `@font-face`）

### 换自己的字体

```bash
typoforge fonts --cjk                                   # 枚举宿主机中文字体

typoforge render post.md --font "PingFang SC"           # 按族名（自动找文件并内嵌）
typoforge render post.md --font-file ./SourceHan.ttf --font-family "思源黑体"
typoforge render post.md --mono "JetBrains Mono"
```

`--font` 会先在宿主机上查找同名族对应的字体文件，找到就内嵌 `@font-face`，找不到时降级为依赖系统字体并在日志里说明。内置子集仍留在字体栈里当兜底（它保证标点、数字、拉丁字符的字形不飘）。

想换掉内置子集（比如团队字体），重建一次即可：`pnpm fonts:build`（需要 python3 + fonttools，只在维护者机器上跑）。

### 批量与管道

```bash
typoforge build ./posts -o output            # 目录内所有 .md 一次出图
cat post.md | typoforge render - --platform xhs   # stdin 直通，无需复制粘贴
```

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

详见 [施工图 · 第二部分 · 图表引擎](docs/施工图.md#part-2)。

## 图片块（图文才算完整）

Markdown 原生图片语法，独占一行即成一等公民 Block：

```markdown
![题注：同时是 alt，也是图下那行小字](./assets/cover.png)
```

- **只吃本地文件**：`https://` 一律拒绝并给出可执行的替代命令 —— 远端图会让同一份源在不同时刻产出不同字节
- **尺寸从文件头读**：PNG / JPEG / GIF / WebP / SVG，不靠渲染期测量，所以分页是确定的
- **编译期内嵌**：读成 `data:` URI 塞进 IR，产物 HTML/PNG/PDF 自带图片，换机器不掉图
- **估算与实绘同源**：`imageBox()` 一个函数算高度，上限画布 62%，保证一页里永远还有正文的位置
- **题注即无障碍**：`![题注]` 的题注渲染成 `<figcaption>`，也是 `alt`
- **纯增量**：没有图片的文档，HTML 与 v0.7 逐字节一致（图片样式按页注入）

### 图片路径怎么找（v3.0）

查找顺序固定，先命中先用：**Studio 工作根 / Markdown 所在目录 → 当前工作目录 → 包内置只读目录**（`templates/`、`examples/`、`assets/`）。后三项只读、且只在用户目录里找不到同名文件时才兜底，所以：

- 模板与示例里的 `./assets/notebook.svg` 装进包里也能直接预览、导出，不再报「找不到图片 / 路径越界」
- 你在工作根放一张同名 `assets/notebook.svg`，用你的，不会被内置图抢走
- 越界仍然拒绝：`/etc/passwd`、`../` 逃出允许目录一律报「图片路径越界」（只允许工作根、Markdown 所在目录与内置资源目录）

Studio 的图片块表单提供「图片路径 + 选择图片… + 缩略图」：选图即上传到工作根 `.studio/uploads/` 并写回相对路径，装裱帧参数原样保留；插入菜单的「图片」块先给一张内置占位图（`./assets/placeholder-image.svg`），不会再插进一个不存在的 `./assets/x.png` 把整页预览弄挂。

### 图片装裱帧（v2.6）

图片行尾可加 `{...}` 装裱参数，或用 Studio「图片装裱」面板 / CLI 设全局默认（单图优先）：

```markdown
![咖啡与手账](./coffee.png){frame=sticky,tone=yellow,rotate=-3}
![产品实拍](./shot.png){frame=polaroid,rotate=2}
```

| 帧 | 效果 | 默认倾斜 |
| --- | --- | --- |
| `plain` | 无装裱（默认，逐字节不变） | 0° |
| `sticky` | 便利贴：暖色纸底 + 细描边 + 顶部胶带 + 轻投影 | -2° |
| `polaroid` | 拍立得：白相纸 + 宽下边 | +3° |
| `frame` | 画框：粗卡纸内衬 + 硬投影 | 0° |
| `card` | 卡片：圆角白底 + 描边 + 柔投影 | 0° |
| `tape` | 胶带贴：仅顶部胶带 + 极细边 | -1° |

可选键：`frame` / `border`（`none|solid|double|dashed|mat`）/ `border-width`（0–40）/ `border-color`（`#RRGGBB`）/ `radius`（0–48）/ `pad`（0–60）/ `shadow`（`none|soft|hard|lift`）/ `rotate`（-15..15°）/ `tone`（`yellow|pink|blue|green|white`）/ `tape`（0|1）。全局参数：`--image-frame` / `--image-border` / `--image-tone` / `--image-rotate`。

旋转与内衬的外接矩形由 `imageFrameBox()` 与分页估算同源计算，超宽自动等比缩小，绝不压字或裁切；所有值走枚举白名单与数值边界，非法值明确报错。

## 内容指令块（大数字 / 金句 / 步骤）

有些句子天生该占一页：一个数字、一句判断、一组步骤。写成段落，它们只能拿到正文字号 —— 一个 `87%` 和一句"我们做得不错"排得一样大，内容里最贵的信息被压成了最平的版式。三种指令块把它们救出来：

````markdown
:::stat 87%
读者只给第一屏三秒
来源：n=1200 阅读记录
:::

:::quote 保罗·兰德
设计是做减法，一直减到不能再减为止
:::

:::steps 上线前的三步
1. 先把标题写到能站住
2. 再删掉一半解释
3. 最后删掉一成形容词
:::
````

- **数字自动拆位**：`87%` 渲染成 `87` + 小一号的 `%`；`￥1,200`、`2.4×`、`1200+` 都认得。少这一号就是廉价模板感
- **序号由版式生成**：`:::steps` 的编号来自 CSS 计数器，用户手打的 `1. 2. 3.` 会被剥掉 —— 插入新步骤不用重排
- **金句平衡断行**：`text-wrap: balance`，不留"最后一行只剩一个孤字"
- **估算与实绘同源**：三种块的尺寸全由 `statMetrics()/quoteMetrics()/stepsMetrics()` 推出，CSS 与高度估算读同一组数
- **错误不静默**：未闭合、未知指令、缺数值、缺说明、空步骤一律精确报错并给出行号（忘写收尾 `:::` 时，撞上标题/代码块/下一条指令都会当场点破）
- **四端通吃**：PNG/PDF 走同一套 CSS；公众号转成内联样式（序号写成真元素，因为微信不认计数器）；X 与纯文本保留数值和署名
- **纯增量**：没有指令块的文档，HTML 与 v0.8 逐字节一致（指令样式按页按种类注入）

Studio 里不用背语法：源码区「插入指令块…」下拉，光标处直接落模板。

## Markdown 支持（v1.0 把地基补齐）

一个卖「Markdown → 卡片」的引擎，最不该缺的是 Markdown 本身。v1.0 之前这里只认半套语法，一份体检报告如下：

| 语法 | v0.9 | v1.0 |
|---|---|---|
| `*斜体*` `_斜体_` | 原样印出来 | `<em>` |
| `***粗斜***` | 变成 `<strong>*粗斜</strong>*` | `<strong><em>` |
| `~~删除线~~` | 原样印出来 | `<del>` |
| `[链接](url "标题")` | 原样印出来 | `<a href title>` |
| `<https://x>` 自动链接 | 印成 `&lt;` | `<a>` |
| `![图](src)` 行内图 | 原样印出来 | 内嵌 `.inline-img` |
| **表格** `\| a \| b \|` | 粘成一行竖线文字 | 真 `<table>`，支持 `:---:` 对齐 |
| `+ 甲` 列表 | 认不出，两行粘一起 | 正常 |
| 嵌套列表 | 层级拍平 | 真嵌套 `<ol>`/`<ul>`，子级重新计数 |
| 列表项续行 | 吞进上一段正文 | 拼回上一项 |
| `- [x] 待办` | 原样印出来 | ☑ / ☐ |
| Setext 标题 `标题\n===` | 变成 `标题===` | 真标题（与 `---` 分隔线不再抢位） |
| `~~~` 代码块 | 粘成一行 | 正常，围栏长度可变 |
| 4 空格缩进代码块 | 当段落 | 当代码 |
| 嵌套引用 `> >` | 印出 `&gt;` | 正常出字，层级变化自动分段 |
| `\*转义\*` | 原样印出来 | 就是星号 |
| 行内代码 `` `**x**` `` | 里面还做粗体 | 原样，`class="inline"` 终于生效 |
| 已有实体 `&amp;` | 二次转义成 `&amp;amp;` | 保持 |
| `hello\nworld` | 粘成 `helloworld` | `hello world` |
| `* * *` 分隔线 | 当成列表 | 分隔线 |

顺带修掉两个老 bug：

- **行内代码一直没有样式**。CSS 写的是 `code.inline`，解析器输出的是裸 `<code>` —— 这个选择器从来没命中过。
- **防溢出重试从来没触发过**。判定用的是 `.content` 的 `scrollHeight`，而它有 `min-height`，内容再少也等于 `clientHeight`。现在改用「最后一个块的底边」量真实高度。

### v1.2：引用里也能有结构

引用不等于"一段斜体的话"。真实文档里引用常常嵌着表格、清单、代码：

```markdown
> 结论先放前面。
>
> | 方案 | 成本 | 结论 |
> | --- | --- | --- |
> | 全量内嵌 | 33 MB/页 | 否决 |
> | 预生成子集 | 9.2 MB | 采用 |
>
> 这一条是 2025 年踩出来的。
```

v1.1 之前它会被压成 `| 方案 | 成本 | 结论 | | --- | ...` 一坨文字，**零警告**。现在是引用容器里渲染真表格，可以跨页拆、续页不重复左边条以外的东西。

配套三件必须一起成立的事：

- **行号**：子块的源码位置仍是**原文件绝对行号**（`> ` 前缀不删行）。所以编辑器里改一个单元格，写回的 md 只有那一行变 —— 这是双向绑定不毁文件的前提
- **回写**：改子块时自动补回 `> ` 前缀；想整块改写一个含子块的引用会**直接报错**，而不是把表格压成一段文字
- **不丢内容**：公众号纯文本备份、X 推文串、`--platform md` 源码回吐都会摊平子块；以前这三种产物里，引用中的内容会凭空消失

嵌套层级也保住了（`> > >` 三层，左边条逐级变细、字号逐级收一档），裸 URL 自动成链接（`https://example.com`，行内代码里的不转）。

### v2.0：最后一批缺口补齐

| 语法 | 效果 | 坑 |
|---|---|---|
| `==高亮==` | 半高底线渐变（不是整块底色，压字） | 四连等号 `====很重要====` 会被读成「`==` + `==很重要` + `==`，靠首字符类排除 `=` 解决；`a == b` 不受影响 |
| `x^2^` / `H~2~O` | 真 `<sup>` / `<sub>` | `~` 被删除线占用，必须先匹配 `~~` 再匹配单 `~` |
| 表格列宽 | 按列内容自动分配，输出 `<colgroup>` | `table-layout:fixed` 后超长数字会溢出，配 `overflow-wrap:anywhere`；列宽上限 82%（两列）/ 55%（三列以上），每列不低于 8% |
| 定义列表 `术语\n: 定义` | `<dl>`：术语当小标题、定义缩进 | 同一术语写多条定义，只出一个 `<dt>`（渲染与估算都要去重） |
| 脚注 `[^1]` | 行内变上标、文末收成「注」区块 | 摘走定义行时必须**留空行**，否则后面所有块的行号全错，回写会改错地方 |

表格列宽不是"平均分"。同一张三列方案表（方案 / 成本 / 结论与理由），
`tableColRatios` 给出的是 **24% / 21% / 55%**，而平均分是 33% / 33% / 33% ——
第三列是长句，33% 会让每行折成三行；55% 刚好两行收住。这是"排版"和"塞进去"的区别。

### 分页：`:::page`（v2.1）

在需要换页的地方单独写一行 `:::page`：

```markdown
# 第一章

正文……

:::page

# 第二章
```

四条规则，都是对着「确定性」这条底线定的：

| 规则 | 为什么 |
|---|---|
| **只提前换页，绝不压缩内容** | 分页符之前的页装到哪算哪。它不能把 120% 的内容硬塞进一页 —— 那要么溢出裁切、要么缩字破坏主题 |
| **不占高度、不出像素** | 它不是一条线，也不会在画面上留下任何空壳 |
| **连着写两个只换一次，写在文末不多页** | 分页符是"意图"而不是"一张纸"，重复或悬空都不该产生空白页 |
| **长图端忽略** | 公众号 / 小红书是一张长图，没有"页"的概念，`support` 里标 `partial` |

**为什么不用 `---`**：CommonMark 里 `---` 是 thematic break（水平线），紧跟段落行时还是
Setext 二级标题 —— 同一个符号已经两义。再占用它做分页，从别处粘来的文档会满篇硬分页。
分页必须是显式指令，只认 `:::page`。

### 分页也一起校准了

估算里每个块末尾都在 `+ pad`，而 `pad` 是画布内边距（90px）—— 那是**页面边距，不是块高**。每个块白送 90px，一屏两次误判就挤掉一整页。现在各分支只算块自身高度，末尾统一加块间距（28px），折行也改成按**像素宽度**算（一个汉字 = 1 个字号的宽，一个拉丁字母 ≈ 0.55）。

| 示例 | v0.9 页数 | v1.0 页数 |
|---|---|---|
| `chart-demo.md` | 7 | **5** |
| `directive-demo.md` | 6 | **4** |
| `image-demo.md` | 4 | **3** |
| `markdown-demo.md` | — | 8（新） |

另外三件事：

- **列表与表格可以跨页拆开**：整块不可拆时，放不下就整块换页，上一页底部留下四五百像素空白。现在按项/按行拆，列表续页的序号接着数（`counter-reset`，CSS 计数器不认 HTML 的 `start`），表格续页重复表头。切点只落在父项边界，两边各留至少两项。
- **标题不再落在页底**：孤零零一行标题、翻页才见内容，是最典型的排版事故。所有块都预留，上限 0.6 页。
- **表头列数不齐会补齐**：少一个竖线不该让整张表退化成段落。

### 支持矩阵（单一真相源）

v1.2 起，这份表格由 `src/support.ts` 生成，三处共用同一份数据：`typoforge check` 的输出、Studio 右上角「支持」面板、以及下面这张表。**测试会断言它与代码逐字一致** —— 这样才不会又退回"文档说支持、代码不支持"。

<!-- support-table:begin -->
| 语法 | 支持 | 说明 | 起始版本 |
| --- | --- | --- | --- |
| 标题 / 段落 / 强调 / 删除线 | 完整 |  | v1.0 |
| 有序 / 无序 / 任务列表（含嵌套与跨页续号） | 完整 |  | v1.0 |
| 表格（对齐、跨页重复表头） | 完整 |  | v1.0 |
| 代码块 / 行内代码 | 完整 |  | v1.0 |
| 图片块（本地文件，编译期内嵌） | 完整 |  | v1.0 |
| 图表块 ```chart | 完整 |  | v1.0 |
| 指令块 :::stat / :::quote / :::steps | 完整 |  | v1.0 |
| 引用内表格 / 图片 / 列表 / 代码块 | 完整 | 含跨页按子块拆分 | v1.2 |
| 嵌套引用层级 | 完整 | 最多 6 层，超出降级为纯文本并告警 | v1.2 |
| 裸 URL 自动链接 | 完整 | 行内代码与已有链接内不转 | v1.2 |
| 行内 HTML 标签 | 有限制 | 一律转义后按文本显示，不解析 |  |
| SVG 图片内的文字 | 有限制 | img 里的 SVG 用不到内嵌字体，字形来自系统字体 |  |
| ==高亮== / 上标 ^x^ / 下标 ~x~ | 完整 | 比较运算与删除线不会被误判 | v1.3 |
| 表格列宽权重 | 完整 | 按内容分配，每列 8%–82%（三列以上 55%） | v1.3 |
| 脚注 [^1]（引用上标 + 文末注） | 完整 | 编号即标签，不自动重排 | v1.4 |
| 定义式列表（`术语` 换行 `: 定义`） | 完整 | 一个术语可挂多条定义 | v1.4 |
| 公式（LaTeX） | 不支持 | 不排期：会引入运行时依赖与数学字体 |  |
| 公众号 @font-face 内嵌 | 不支持 | 微信编辑器会剥掉，改用字体栈 |  |
| 远端图片 URL | 不支持 | 确定性要求，直接报错要求落盘 |  |
<!-- support-table:end -->

「有限制」必须写明限制，否则等同于「完整」；「不支持」必须明确报错或降级到正文，不许静默。

## 主题工厂：9 个设计模板 + 16 张场景模板 + 16 平台（6 深度 + 10 通用）

不比库存，比产能。主题和平台都是**算出来的 / 注册进来的**，不是手写堆出来的。量产主题库存（色相 × 原型 × 密度的排列组合）已移除——真正决定开箱效果的是「场景模板 + 配套主题」，以及一行配方按需派生。

现成模板 9 个（`themes/*.json`，Studio 主题下拉第一组，可直接 `--theme <id>`）：

| 主题 | 骨骼 | 适合 |
|---|---|---|
| `editorial` | 衬线 · 书刊 | 长文、专栏 |
| `swiss` | 无衬线 · 12 栏栅格 | 数据、理性叙述 |
| `magazine` | 衬线巨标 · 暖米底 · 深红强调 | 专题、深度报道 |
| `dark` | 深底亮字 · 青绿强调 | 技术报告、夜间阅读 |
| `brief` | 密排 · 蓝强调 · 小圆角 | 周报、结论先行 |
| `literary` | 细字阶 · 2.05 行高 | 随笔、散文 |
| `poster` | 巨型字阶 · 黑底红字 | 金句、封面 |
| `warm` | 暖橙 · 大圆角 | 社群周报、内部通报 |
| `base` | 母版，其余主题都 `extends` 它 | 自定义起点 |

```bash
bash scripts/verify.sh              # 全量验证 31 步
node dist/cli.js platforms          # 列出 16 个注册平台
node dist/cli.js theme factory --hue 210 --archetype swiss --density relaxed   # 一行配方出一套主题
typoforge render a.md --platform weibo -o out     # 任意注册平台直接可用
```

- **换主题 = 换版式**：`LayoutRecipe` 把栅格、装饰线、封面标识、列表符号、圆角、页眉页脚布局全部参数化。5 个原型（书刊/瑞士/极简/浓烈/粗野）产生**结构性差异**，不是换个颜色。
- **OKLCH 色彩引擎**：零依赖自实现，认知均匀色彩空间；黄金角配色从母版派生，明度阶梯防撞黑，WCAG 对比度不达标自动提亮（实测 1.08:1 → 4.78:1）。
- **模数字阶**：`scale[k] = round(scale[k-1] × ratio)`，取代手写数组；密度档控制行高/字阶/留白。
- **平台注册表**：`PlatformAdapter` 接口 + `registerPlatform()`，`dispatch` 主逻辑**零 case 分支**；运行时注入新平台无需改主代码。6 个完整适配（`xhs`/`wechat`/`x`/`pdf`/`md`/`html`）+ 10 个通用适配。
- **确定性不退化**：默认配方走 editorial/normal 等价路径，v0.4 四端哈希逐字节不变；200 套抽样 10/10 双次渲染一致。

详见 [施工图 · 第三部分 · 设计系统](docs/施工图.md#part-3)。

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
④ 排版引擎 Layout：版式决策 → 规则式高度估算 + 浏览器实测防溢出 → 分页
⑤ 渲染层   Renderer：Playwright / PDF
⑥ 分发层   Adapters：公众号 / 小红书 / X / PDF
⑦ 应用层   Studio：零构建 Web 编辑器
```

核心四层（①②③④）纯函数、无 IO，层间只通过数据契约通信。详见 [施工图 · 第一部分 · 总纲](docs/施工图.md#part-1)。

## 保证

- **零乱码**：内置 7,564 字子集（GB2312 全集）+ 真实字形度量；屏蔽系统字体后产物逐字节不变
- **零溢出**：渲染后测量真实高度，超限自动降级重排，重试 6 次
- **零随机**：固定时间戳、确定性分页、无外部依赖
- **自动发现浏览器**：优先环境变量 → Playwright 自带 → 扫描缓存目录，无需手动配置；缺引擎时自举下载（`typoforge doctor` 只看不修）

## 主题

JSON 格式，可继承。内置 9 套设计模板（`editorial` / `swiss` / `magazine` / `dark` / `brief` / `literary` / `poster` / `warm` / `base`），另有 16 张场景模板（`templates/`，自带配套主题）。也可写配方一行派生：`theme factory --hue 210 --archetype swiss --density relaxed`。

## Roadmap

- [x] S0 地基：ContentIR + 解析器
- [x] S1 闭环：小红书卡片出图
- [x] S2 多端：公众号 / X / PDF 适配器
- [x] S3 体验：可视化 Studio + 源码双向绑定
- [x] S4 生态：主题包 + 团队品牌资产 + 插件机制
- [x] C 图表引擎：五种确定性 SVG 图表，六层集成 + 四端适配
- [x] M 印钞机：版式参数化 + OKLCH 主题工厂（200 套）+ 平台注册表（16 个）
- [x] P 纸张系统：8 类确定性背景 + 图片内嵌
- [x] F 画幅控制：15 种比例 + 任意像素尺寸
- [x] T 宿主机字体：枚举 / 指定族名 / 字体文件内嵌
- [x] E 工程规范：MIT LICENSE + GitHub Actions CI + 全量单元测试 + npm 元数据
- [x] S5 参数台：Studio 收口全部参数（画幅/纸张/配色/字体/版式）+ 等价命令 + 深链 + ZIP 导出 + 另存主题
- [x] S5.1 文件进出：打开 .md / 拖放 / Ctrl+O 三入口 + 上传落盘 + 等价命令输入同步
- [x] I 图片块：本地图内嵌 data URI + 题注 + 封面吃图 + 标题不跟图表分家
- [x] D 内容指令块：`:::stat` / `:::quote` / `:::steps` —— 大数字页、金句页、步骤页，错误不静默 + Studio 一键插入
- [x] E Markdown 内核重写：行内引擎（强调/链接/转义/实体）+ 块级补齐（表格/嵌套列表/Setext/围栏变体/嵌套引用）
- [x] F 分页校准：估算去掉 90px 系统性偏差、按像素宽折行、列表与表格跨页拆分、标题不落页底
- [x] G 分发层：`playwright` 移出必需依赖 + 资源根解析（全局安装不再"装了但一套主题都没有"）+ 自举下载 + `doctor`
- [x] H 字体内嵌：预生成子集 + `page.route` 供字节，屏蔽系统 CJK 后 PNG 逐字节不变
- [x] J 引用内子块：表格/列表/代码/嵌套引用在引用里正常排版，行号映射与回写保真
- [x] K 降级可见性：`src/support.ts` 单一真相源（CLI / Studio / README 三处同源）+ 空 catch 扫描测试
- [x] L 三模式：快 / 细 / 源，一个类名切换，不重渲染不丢内容
- [x] M 首屏模板：周报 / 金句卡 / 数据简报 / 长文，打开就是成品
- [x] N 块编辑：改 / 型 / 插 / 换序 / 删除 + 20 步撤销，全部落成 md 区间替换
- [x] O 回写保真：token 级 diff，改一个字不洗掉 `**加粗**` / `[链接]()` / `` `代码` ``，跨标记降级并告警
- [x] P 富文本粘贴：Word / 飞书 / 网页 → Markdown，纯字符串实现，服务端一份代码注入前端
- [x] Q 跨平台哈希：结构层（planHash）三平台逐字节一致，像素层（pixelHash）同平台一致
- [x] R 桌面应用：Electron 三平台打包，复用同一个 Studio 服务，工作根落到 `文稿/TypoForge`

## 版本

当前 **v3.0.0** —— 图片块与内置静态资源修复：包内 `templates/`、`examples/`、`assets/` 作为只读兜底根参与图片解析（模板「图文手账」与含图示例在任意工作根下都能预览/导出），图片块表单可改路径、选图上传、看缩略图，插入图片块改用内置占位图；发布流程新增 `scripts/check-pack.mjs` 拆 `app.asar` 逐项断言静态资源在包内。同时保留 v2.7.0 块级表单与文档属性、v2.6.0 场景模板与图片装裱、v2.5.0 安全边界与正确性补强，以及 v2.0 起「一个装得上、点得开、改得动的桌面应用」的交付形态。版本真相源是 `package.json` 与 `src/version.ts`，发布前由 `scripts/version-gate.mjs` 校验一致。

| 维度 | v1.2 | v2.0 |
|---|---|---|
| 交付形态 | `npm i -g` → CLI | 三平台安装包（dmg / nsis / AppImage），双击即用 |
| 入门门槛 | 会写 Markdown、会敲命令 | 打开就有成品模板，右栏 6 个控件 |
| 编辑 | 改 md 再重渲染 | 预览里直接改块，格式不丢 |
| 语法 | 缺高亮/上下标/脚注/定义列表 | 补齐（公式明确不做） |
| 确定性证明 | 同机双次字节一致 | + 跨平台结构哈希一致（三平台 CI） |

Markdown 内核完整（行内 + 表格 + 嵌套 + 跨页 + 引用内子块 + 高亮/上下标/脚注/定义列表）、
图表/图片/指令块、9 套设计模板 × 16 张场景模板 × 16 平台（6 个深度适配、10 个通用适配）、纸张/画幅全线收官，
字体为**内置子集**（跨机字形一致，屏蔽系统字体后哈希不变）。

CLI 与 Studio 与桌面版共用同一套参数语义，面板上每一项都能还原成命令。零 AI、零 API、离线可跑。

## 测试

```bash
pnpm build && pnpm test    # 全量单元测试（node:test，无需额外框架）
bash scripts/verify.sh      # 端到端 32 步
pnpm baseline               # 只比基线（页数 + 结构哈希），秒级
```

32 步覆盖：环境与依赖 / 编译 + 全量单测 / 浏览器可用性 / 自检 + 图表引擎 / 四平台双次渲染确定性 /
参数台（画幅·纸张·配色·版式）/ 图片块 / 指令块 / Markdown 语法 / `doctor` 分发形态 / 首屏模板 /
字体自包含（屏蔽系统 CJK 后逐字节不变）/ 回写保真 / A1 内容正确性 / A2 视觉正确性 / A3 降级策略 /
A4 压力稿与规则预检 / v2.5.0 C1 安全边界 / C2 内容与解析 / C3 布局同源 / C4 Studio 与工程 / 版本一致性闸门 /
B1 中文图片路径与名称 / B2 frontmatter 与模板变量 / B3 自动草稿与撤销重做 /
B4 显式写回源文件 / B5 导出阶段与错误码 / v2.7 语法具象化 / v3.0 内置静态资源与图片块 / 跨平台基线。

CI 在 GitHub Actions 上跑 9 个 job（Linux 与 Windows 按矩阵铺开，macOS 合并成单个 job）：

| job | 平台 | 验什么 |
|---|---|---|
| 测试 | Linux / Windows | 全量单元测试断言 + CLI 自检 |
| 结构哈希 | Linux / Windows | 页数与 `planHash` 与基线逐字节一致 + 同平台双次像素一致 |
| 全量验证 | Linux | 上面那 31 步 |
| 打包冒烟 | Linux / Windows | 各打一次 `--dir`，真机启动看 `SMOKE_OK` |
| macOS 全套 | macOS | 单测 + 结构哈希 + `--dir` 打包（arm64 / x64 / Legacy）+ 真机启动看 `SMOKE_OK` |
| Node 20 | Linux | 最低支持版本跑单测与版本闸门 |

> **为什么 macOS 只留一个 job**：GitHub 公共 macOS runner 容量紧张时，排队满 15 分钟会被平台直接取消（官方注解是容量约束，不是代码失败）。原先「测试 / 结构哈希 / 打包冒烟」各要一次 macOS runner，三次排队任一次失手整套 CI 就红。收拢后 macOS runner 只申请一次；`release.yml` 同理把 macOS 主包与 Legacy 包并入同一 job 串行构建，避免发版被二次排队打断。

打 tag 触发 `release.yml`：Linux / macOS / Windows 各自在原生 runner 上出安装包（macOS job 顺带构建 Legacy 10.15 包），汇总发 Release。

## 许可证

MIT
