#!/usr/bin/env bash
# TypoForge 一键验证脚本（macOS / Linux 通用）
# 用法：bash scripts/verify.sh
set -euo pipefail
cd "$(dirname "$0")/.."

ok()   { printf "  ✓ %s\n" "$1"; }
info() { printf "\n=== %s ===\n" "$1"; }

# 跨平台 sha256：macOS 用 shasum，Linux 用 sha256sum
if command -v shasum >/dev/null 2>&1; then
  _sha() { shasum -a 256 "$@"; }
else
  _sha() { sha256sum "$@"; }
fi
# 目录内容哈希：排除 manifest.json（含路径差异），对文件列表+内容做确定性摘要
hash_dir() {
  # 只取「文件名 + 内容哈希」参与汇总：排除目录前缀（跨目录比对才不会误报），
  # 同时把文件名纳入，防止内容互换位置却判为一致
  find "$1" -type f ! -name manifest.json | sort | while IFS= read -r _f; do
    printf '%s %s\n' "$(basename "$_f")" "$(_sha "$_f" | cut -d' ' -f1)"
  done | _sha | cut -d' ' -f1
}

info "1/13 环境检查"
node -v
node -e 'const v=+process.versions.node.split(".")[0];if(v<20){console.error("✗ 需要 Node >= 20");process.exit(1)}'
if command -v pnpm >/dev/null 2>&1; then
  pnpm -v
elif command -v corepack >/dev/null 2>&1; then
  echo "  pnpm 未安装，通过 corepack 启用..."
  corepack enable
  pnpm -v
else
  echo "✗ 请先安装 pnpm: npm i -g pnpm"; exit 1
fi
ok "环境就绪"

info "2/13 安装依赖"
pnpm install --frozen-lockfile 2>/dev/null || pnpm install

info "3/13 编译"
pnpm build
ok "编译通过"

info "4/13 浏览器可用性"
if node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1; then
  ok "Chromium 可用"
else
  echo "  未发现可用 Chromium，执行 playwright install chromium..."
  pnpm exec playwright install chromium
  node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1
  ok "Chromium 安装并验证通过"
fi

info "5/13 自检 + 图表引擎"
node dist/cli.js selftest
node dist/cli.js chart check examples/chart-demo.md

info "6/13 四平台双次渲染确定性（含图表的 chart-demo）"
rm -rf .verify
mkdir -p .verify
for p in xhs wechat x pdf; do
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-a" >/dev/null 2>&1
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-b" >/dev/null 2>&1
  ha=$(hash_dir ".verify/$p-a"); hb=$(hash_dir ".verify/$p-b")
  if [ "$ha" = "$hb" ]; then ok "$p 双次渲染字节一致 ($ha)"; else echo "  ✗ $p 哈希不一致"; exit 1; fi
done

info "7/13 参数台（画幅/纸张/配色/版式）"
# 同一套覆盖参数渲染两次：Studio 面板上的每一项都必须可复现
PARAMS=(--ratio 16:9 --paper "grid:size=48" --accent "#1E6F9F" --archetype swiss --density compact)
node dist/cli.js render examples/demo.md --platform xhs "${PARAMS[@]}" -o .verify/param-a >/dev/null 2>&1
node dist/cli.js render examples/demo.md --platform xhs "${PARAMS[@]}" -o .verify/param-b >/dev/null 2>&1
pa=$(hash_dir .verify/param-a); pb=$(hash_dir .verify/param-b)
if [ "$pa" = "$pb" ]; then ok "参数覆盖双次渲染字节一致 ($pa)"; else echo "  ✗ 参数覆盖哈希不一致"; exit 1; fi

# Studio HTTP 冒烟：config → preview → 关服务（不依赖浏览器，秒级）
node -e '
const { createStudioServer } = require("./dist/studio");
(async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const cfg = await (await fetch("http://127.0.0.1:" + port + "/api/config")).json();
  const pv = await (await fetch("http://127.0.0.1:" + port + "/api/preview", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ markdown: "# 标题\n\n正文", state: { ratio: "16:9", paper: "grid", archetype: "swiss", density: "compact" } }),
  })).json();
  const okAll = cfg.papers.length === 8 && cfg.ratios.length >= 12 && cfg.archetypes.length === 5
    && pv.meta.canvas.height === 608 && pv.meta.paper === "grid" && pv.meta.recipe === "swiss/compact";
  server.close();
  if (!okAll) { console.error("  ✗ Studio 接口返回不符合预期"); process.exit(1); }
  console.log("    " + cfg.ratios.length + " 种画幅 · " + cfg.papers.length + " 类纸张 · "
    + cfg.archetypes.length + " 原型 · " + cfg.densities.length + " 密度 · " + cfg.platforms.length + " 平台 · 预览 "
    + pv.meta.canvas.width + "×" + pv.meta.canvas.height + " / " + pv.meta.pages + " 页");
})();
'
ok "Studio 参数台接口全通"

# Markdown 上传：真发一次文件，确认落盘路径与等价命令同步（面板「打开 .md」走的同一条链路）
node -e '
const fs = require("fs");
const { createStudioServer } = require("./dist/studio");
(async () => {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  const base = "http://127.0.0.1:" + port;
  const body = "# 上传测试\n\n正文一段。\n";
  const up = await (await fetch(base + "/api/upload?name=" + encodeURIComponent("上传测试.md"), {
    method: "POST", body,
  })).json();
  const pv = await (await fetch(base + "/api/preview", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ markdown: body, state: { file: up.path } }),
  })).json();
  const okAll = /\.studio\/uploads\/上传测试\.md$/.test(up.path)
    && pv.cli.includes(up.path) && pv.meta.pages === 1;
  // 清理上传的临时文件，别把工作区搞脏
  try { fs.unlinkSync(up.path); } catch {}
  server.close();
  if (!okAll) { console.error("  ✗ Markdown 上传链路异常"); process.exit(1); }
  console.log("    上传落盘 " + up.path + " · 等价命令输入同步 · 预览 " + pv.meta.pages + " 页");
})();
'
ok "Markdown 上传（文件 → 落盘 → 预览 → 等价命令）"

info "8/13 图片块（编译期内嵌 / 双次哈希 / 边界报错）"
node dist/cli.js render examples/image-demo.md --platform xhs -o .verify/img-a >/dev/null 2>&1
node dist/cli.js render examples/image-demo.md --platform xhs -o .verify/img-b >/dev/null 2>&1
ka=$(hash_dir .verify/img-a); kb=$(hash_dir .verify/img-b)
if [ "$ka" = "$kb" ]; then ok "图文混排双次渲染字节一致 ($ka)"; else echo "  ✗ 图片渲染哈希不一致"; exit 1; fi

# 内嵌校验：渲染出的 HTML 里必须是 data URI 而不是外链（否则换机器就掉图）
if node -e '
const fs = require("fs");
const { compileToPlan, loadTheme } = require("./dist/compiler");
const { buildHTML } = require("./dist/renderer");
const md = fs.readFileSync("examples/image-demo.md", "utf-8");
const t = loadTheme("editorial");
const { plan } = compileToPlan(md, t, "image-demo.md", { baseDir: "examples" });
const html = plan.pages.map((p, i) => buildHTML(p, t, i + 1, plan.pages.length, 1)).join("\n");
const okAll = html.includes("data:image/svg+xml;base64,") && html.includes("<figcaption>")
  && !/<img[^>]+src="\.\//.test(html);
process.exit(okAll ? 0 : 1);
' ; then ok "图片已内嵌为 data URI，题注渲染为 figcaption"; else echo "  ✗ 图片未内嵌"; exit 1; fi

# 边界：缺图必须硬失败，绝不静默出一张没图的卡片
printf '# T\n\n![x](./missing.png)\n' > .verify/missing.md
if node dist/cli.js render .verify/missing.md -o .verify/missing-out >/dev/null 2>&1; then
  echo "  ✗ 缺图未报错"; exit 1
else
  ok "缺图明确报错（不静默降级）"
fi

info "9/13 指令块（大数字 / 金句 / 步骤）"
node dist/cli.js render examples/directive-demo.md --platform xhs -o .verify/dir-a >/dev/null 2>&1
node dist/cli.js render examples/directive-demo.md --platform xhs -o .verify/dir-b >/dev/null 2>&1
da=$(hash_dir .verify/dir-a); db=$(hash_dir .verify/dir-b)
if [ "$da" = "$db" ]; then ok "指令块双次渲染字节一致 ($da)"; else echo "  ✗ 指令块哈希不一致"; exit 1; fi

# 结构判据：数字与单位分开、署名独立成 cite、序号来自 CSS 计数器（不是手打的数字）
if node -e '
const fs = require("fs");
const { compileToPlan, loadTheme } = require("./dist/compiler");
const { buildHTML } = require("./dist/renderer");
const md = fs.readFileSync("examples/directive-demo.md", "utf-8");
const t = loadTheme("editorial");
const { plan } = compileToPlan(md, t, "directive-demo.md");
const html = plan.pages.map((p, i) => buildHTML(p, t, i + 1, plan.pages.length, 1)).join("\n");
const okAll = html.includes("<span class=\"stat-num\">87</span><span class=\"stat-unit\">%</span>")
  && /<cite>保罗·兰德<\/cite>/.test(html)
  && html.includes("counter(st,decimal-leading-zero)")
  && html.includes("text-wrap:balance");
process.exit(okAll ? 0 : 1);
' ; then ok "指令块结构正确（数字/单位分离 · 署名 cite · 序号计数器 · 金句平衡断行）"; else echo "  ✗ 指令块结构不符"; exit 1; fi

# 边界：未闭合的指令块必须硬失败（静默吞掉半篇文章是最难查的错）
printf ':::stat 87%%\n说明句\n\n## 忘了收尾\n\n正文\n' > .verify/bad-dir.md
if node dist/cli.js render .verify/bad-dir.md -o .verify/bad-dir-out >/dev/null 2>&1; then
  echo "  ✗ 未闭合的指令块未报错"; exit 1
else
  ok "未闭合指令块明确报错（不静默吞内容）"
fi

info "10/13 Markdown 语法（表格 / 嵌套 / 续排 / 跨页拆分）"
node dist/cli.js render examples/markdown-demo.md --platform xhs -o .verify/md-a >/dev/null 2>&1
node dist/cli.js render examples/markdown-demo.md --platform xhs -o .verify/md-b >/dev/null 2>&1
ma=$(hash_dir .verify/md-a); mb=$(hash_dir .verify/md-b)
if [ "$ma" = "$mb" ]; then ok "全语法文档双次渲染字节一致 ($ma)"; else echo "  ✗ Markdown 全语法渲染哈希不一致"; exit 1; fi

# 结构判据：表格是真 table、列表是真嵌套、中英软换行有空格、行内代码带 .inline
if node -e '
const fs = require("fs");
const { compileToPlan, loadTheme } = require("./dist/compiler");
const { buildHTML } = require("./dist/renderer");
const { parseMarkdown } = require("./dist/parser");
const md = fs.readFileSync("examples/markdown-demo.md", "utf-8");
const t = loadTheme("editorial");
const { plan } = compileToPlan(md, t, "markdown-demo.md");
const html = plan.pages.map((p, i) => buildHTML(p, t, i + 1, plan.pages.length, 1)).join("\n");
const ir = parseMarkdown(md);
const hasTableBlock = ir.blocks.some((b) => b.type === "table");
const nested = ir.blocks.some((b) => (b.listTree || []).some((it) => it.depth > 0));
const okAll = html.includes("<table>") && html.includes(".table-slot table")
  && /<ol class="num-list"><li>[^<]*<ol class="num-list">/.test(html)
  && html.includes("code class=\"inline\"")
  && html.includes("<strong>") && html.includes("<em>") && html.includes("<del>")
  && html.includes("<a href=")
  && html.includes("hello world here")
  && hasTableBlock && nested;
process.exit(okAll ? 0 : 1);
' ; then ok "表格出真 table · 列表真嵌套 · 强调与代码就位 · 软换行不粘连"; else echo "  ✗ Markdown 语法渲染不符"; exit 1; fi

# 跨页拆分：长列表要能拆开且序号续排（拆不出续排就会出现两页都从 01 数）
if node -e '
const { splitBlock } = require("./dist/layout");
const { loadTheme } = require("./dist/compiler");
const { parseMarkdown } = require("./dist/parser");
const t = loadTheme("editorial");
const b = parseMarkdown("1. 甲\n   1. 甲一\n2. 乙\n   1. 乙一\n3. 丙\n4. 丁").blocks[0];
const parts = splitBlock(b, t, 300);
if (!parts) process.exit(1);
const total = parts.head.listTree.length + parts.tail.listTree.length;
process.exit(total === b.listTree.length && parts.tail.listStart === 1 + parts.head.listTree.length ? 0 : 1);
' ; then ok "列表可跨页拆分，续页序号接着数"; else echo "  ✗ 列表跨页拆分异常"; exit 1; fi

# 边界：只有表头没有分隔行，不能当表格（否则任何带竖线的段落都会变表格）
if node -e '
const { parseMarkdown } = require("./dist/parser");
const b = parseMarkdown("| a | b |\n只是文字").blocks[0];
process.exit(b.type === "paragraph" ? 0 : 1);
' ; then ok "带竖线的普通段落不会被误判成表格"; else echo "  ✗ 表格误判"; exit 1; fi

info "11/13 分发形态：doctor 自检 + 空目录下资源可达（全局安装后的两个必过项）"
if node dist/cli.js doctor >/tmp/tf-doctor.log 2>&1; then
  ok "doctor 全部通过"
else
  echo "  ✗ doctor 未通过："
  sed 's/^/    /' /tmp/tf-doctor.log
  exit 1
fi

# 资源必须跟着包走，不能靠 cwd —— 否则 npm i -g 之后「装成功但一套主题都没有」
CLI_ABS="$(pwd)/dist/cli.js"
EMPTY_DIR="$(mktemp -d)"
if (cd "$EMPTY_DIR" && node "$CLI_ABS" themes 2>/dev/null | grep -q 'editorial'); then
  ok "空目录下仍能列出内置主题（资源根解析正确）"
else
  echo "  ✗ 空目录下找不到主题 —— 全局安装的用户会看到 0 套主题"
  rm -rf "$EMPTY_DIR"
  exit 1
fi
rm -rf "$EMPTY_DIR"

info "12/13 字体自包含：屏蔽系统 CJK 字体后，出图必须一个字节都不变"
#
# 这是 v1.2 唯一可信的证明（施工图 §22.6）：不是"看起来对了"，是"删掉系统字体后哈希不变"。
# 做法：用一份只 reject CJK 字体文件的 fontconfig，重跑同一份文档，逐页 cmp。
# 直接替换 FONTCONFIG_FILE 会让 fontconfig 连 /etc/fonts/fonts.conf 都不读（等于 0 种字体），
# 必须 include 原配置再追加 rejectfont —— 这是我们踩过的坑，写在这里免得下次重踩。
if command -v fc-list >/dev/null 2>&1 && [ -f /etc/fonts/fonts.conf ]; then
  NOCJK="$(pwd)/.verify/nocjk.conf"
  cat > "$NOCJK" <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <selectfont><rejectfont>
    <glob>/usr/share/fonts/**/Noto*CJK*</glob>
    <glob>/usr/local/share/fonts/**/Noto*CJK*</glob>
    <glob>$HOME/.fonts/**/Noto*CJK*</glob>
    <pattern><patelt name="family"><string>Noto Serif CJK *</string></patelt></pattern>
    <pattern><patelt name="family"><string>Noto Sans CJK *</string></patelt></pattern>
    <pattern><patelt name="family"><string>Noto Sans Mono CJK *</string></patelt></pattern>
  </rejectfont></selectfont>
</fontconfig>
XML
  # FONTCONFIG_FILE 必须是绝对路径：相对路径 fontconfig 会直接忽略，症状是"屏蔽了但一个都没少"
  left=$(FONTCONFIG_FILE="$NOCJK" fc-list 2>/dev/null | grep -ci 'cjk' || true)
  if [ "${left:-0}" -gt 0 ]; then
    echo "  ⚠ 屏蔽后仍有 ${left} 个 CJK 字面，这台机器的字体布局与本脚本预期不同，跳过该项比对"
  else
    rm -rf .verify/cjk-on .verify/cjk-off
    node dist/cli.js render examples/markdown-demo.md --platform xhs --theme editorial -o .verify/cjk-on >/dev/null 2>&1
    FONTCONFIG_FILE="$NOCJK" node dist/cli.js render examples/markdown-demo.md --platform xhs --theme editorial -o .verify/cjk-off >/dev/null 2>&1
    bad=0
    for f in .verify/cjk-on/*.png; do
      b=$(basename "$f")
      cmp -s "$f" ".verify/cjk-off/$b" || { echo "  ✗ 屏蔽 CJK 后 $b 变了 —— 有字形来自系统字体"; bad=$((bad+1)); }
    done
    if [ "$bad" = "0" ]; then
      ok "屏蔽系统 CJK 后 8 页逐字节一致（字形全部来自内置子集）"
    else
      exit 1
    fi
  fi
else
  echo "  ⚠ 跳过：本机无 fontconfig（macOS 走 CoreText，这条只能在 Linux 上验）"
fi

info "13/13 字体信息（影响字形细节，不影响能否运行）"
# 注意：此处不可用 grep -q —— 命中即退会让上游 fc-list 收到 SIGPIPE，
# 在 set -o pipefail 下导致整条管道误判为失败。读完整个流再重定向。
if command -v fc-list >/dev/null 2>&1 && fc-list 2>/dev/null | grep -i 'Noto Serif CJK' >/dev/null; then
  ok "检测到思源宋体（Noto Serif CJK SC）"
else
  echo "  ⚠ 未检测到思源 CJK 字体；中文不会乱码，但字形/排版细节会与开发环境不同"
  echo "    macOS 安装：brew install --cask font-noto-cjk font-noto-sans-mono-cjk-sc"
fi

printf "\n=== 全部通过 ===\n"
printf "产物在 .verify/ 下；可视化编辑器：pnpm studio → http://localhost:4321\n"
