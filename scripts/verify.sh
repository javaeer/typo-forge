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
# 目录内容哈希：与 scripts/hashdir.mjs 同源（相对路径 + 内容，排除 manifest.json）。
# 走 node 而不是 shasum/sha256sum，是为了 Windows 上算出的值与 macOS/Linux 完全一致
# —— 跨平台哈希验证的前提就是"同一个函数"，而不是"看起来都在算 sha256"。
hash_dir() {
  node scripts/hashdir.mjs "$1" | cut -d' ' -f1
}

info "1/34 环境检查"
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

info "2/34 安装依赖"
pnpm install --frozen-lockfile 2>/dev/null || pnpm install

info "3/34 编译 + 单元测试"
pnpm build >/dev/null
ok "编译通过"
# 226 项断言（含语法批次 B/C、块编辑、回写保真、富文本粘贴、静默降级扫描）
# 只在失败时把 TAP 尾巴打出来：全绿时刷 200 行没人看，红了却看不到原因才是灾难
if ut=$(node --test tests/*.test.mjs 2>&1); then
  n=$(printf '%s\n' "$ut" | sed -n 's/^# pass //p')
  ok "单元测试 ${n:-?} 项全过"
else
  printf '%s\n' "$ut" | tail -40
  echo "  ✗ 单元测试失败"; exit 1
fi

info "4/34 浏览器可用性"
if node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1; then
  ok "Chromium 可用"
else
  echo "  未发现可用 Chromium，执行 playwright install chromium..."
  pnpm exec playwright install chromium
  node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1
  ok "Chromium 安装并验证通过"
fi

info "5/34 自检 + 图表引擎"
node dist/cli.js selftest
node dist/cli.js chart check examples/chart-demo.md

info "6/34 四平台双次渲染确定性（含图表的 chart-demo）"
rm -rf .verify
mkdir -p .verify
for p in xhs wechat x pdf; do
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-a" >/dev/null 2>&1
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-b" >/dev/null 2>&1
  ha=$(hash_dir ".verify/$p-a"); hb=$(hash_dir ".verify/$p-b")
  if [ "$ha" = "$hb" ]; then ok "$p 双次渲染字节一致 ($ha)"; else echo "  ✗ $p 哈希不一致"; exit 1; fi
done

info "7/34 参数台（画幅/纸张/配色/版式/字号/各级字号）"
# 同一套覆盖参数渲染两次：Studio 面板上的每一项都必须可复现
PARAMS=(--ratio 16:9 --paper "grid:size=48" --accent "#1E6F9F" --archetype swiss --density compact --font-scale 1.2 --font-size "body=36,table=24")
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
    body: JSON.stringify({ markdown: "# 标题\n\n正文", state: { ratio: "16:9", paper: "grid", archetype: "swiss", density: "compact", fontScale: 1.2 } }),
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
if node --test tests/v251-font-parts.test.mjs >/dev/null 2>&1; then
  ok "各部分字号独立控制（30 部件 / 单部件互不干扰 / 估算实绘同源 / 优先级 / Studio⇄CLI）"
else
  echo "  ✗ 各部分字号测试失败，跑 node --test tests/v251-font-parts.test.mjs 看详情"; exit 1
fi
if node --test tests/v251-font-scale.test.mjs >/dev/null 2>&1; then
  ok "全局字号倍率专项（默认零影响 / 全字号同源 / 正交可复现 / 边界非法值 / Studio⇄CLI）"
else
  echo "  ✗ 全局字号倍率测试失败，跑 node --test tests/v251-font-scale.test.mjs 看详情"; exit 1
fi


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

info "8/34 图片块（编译期内嵌 / 双次哈希 / 边界报错）"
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
if node --test tests/v260-image-frame.test.mjs >/dev/null 2>&1; then
  ok "v2.6 图片装裱帧（6 帧 / 外边框 / 倾斜角度 / 估算实绘同源 / 单图覆盖全局 / 安全 / Studio⇄CLI）"
else
  echo "  ✗ 图片装裱帧测试失败，跑 node --test tests/v260-image-frame.test.mjs 看详情"; exit 1
fi

info "9/34 指令块（大数字 / 金句 / 步骤）"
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

info "10/34 Markdown 语法（表格 / 嵌套 / 续排 / 跨页拆分）"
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
// A1-2：续号按顶层项数（子项不占号）
const topDepth = Math.min(...parts.head.listTree.map((t) => t.depth));
const topCount = parts.head.listTree.filter((t) => t.depth === topDepth).length;
process.exit(total === b.listTree.length && parts.tail.listStart === 1 + topCount ? 0 : 1);
' ; then ok "列表可跨页拆分，续页序号接着数"; else echo "  ✗ 列表跨页拆分异常"; exit 1; fi

# 边界：只有表头没有分隔行，不能当表格（否则任何带竖线的段落都会变表格）
if node -e '
const { parseMarkdown } = require("./dist/parser");
const b = parseMarkdown("| a | b |\n只是文字").blocks[0];
process.exit(b.type === "paragraph" ? 0 : 1);
' ; then ok "带竖线的普通段落不会被误判成表格"; else echo "  ✗ 表格误判"; exit 1; fi

info "11/34 分发形态：doctor 自检 + 空目录下资源可达（全局安装后的两个必过项）"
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

info "12/34 首屏模板：16 份模板都要能 check 通过并出图（否则用户点开就看见报错）"
TPL_COUNT=$(ls templates/*.md 2>/dev/null | wc -l | tr -d ' ')
[ "$TPL_COUNT" = "16" ] || { echo "  ✗ 模板数应为 16，实为 $TPL_COUNT"; exit 1; }
TPL_BAD=0
for t in templates/*.md; do
  name=$(basename "$t")
  if node dist/cli.js check "$t" >/dev/null 2>&1; then
    echo "  ✓ templates/$name"
  else
    echo "  ✗ templates/$name 体检失败"; TPL_BAD=$((TPL_BAD+1)); continue
  fi
  # 拿模板自带的主题渲染首页：模板与主题是一起设计的，换主题好看不好看是另一回事
  th=$(node -e "const{TEMPLATES}=require('./dist/templates');const t=TEMPLATES.find(x=>x.file==='$name');process.stdout.write(t?t.theme:'editorial')")
  rm -rf ".verify/tpl-$name"
  if node dist/cli.js render "$t" --platform xhs --theme "$th" -o ".verify/tpl-$name" >/dev/null 2>&1; then
    n=$(ls ".verify/tpl-$name"/*.png 2>/dev/null | wc -l | tr -d ' ')
    echo "    主题 $th → $n 页"
  else
    echo "  ✗ templates/$name 渲染失败"; TPL_BAD=$((TPL_BAD+1))
  fi
done
[ "$TPL_BAD" = "0" ] && ok "$TPL_COUNT 份模板全部可体检、可出图" || { echo "  ✗ $TPL_BAD 份模板有问题"; exit 1; }
if node --test tests/v260-templates.test.mjs >/dev/null 2>&1; then
  ok "场景模板专项（16 张清单/文件一致 · 4 组分组 · 主题配套 · check/渲染全过）"
else
  echo "  ✗ 场景模板专项失败，跑 node --test tests/v260-templates.test.mjs 看详情"; exit 1
fi

info "13/34 字体自包含：屏蔽系统 CJK 字体后，出图必须一个字节都不变"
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

info "14/34 字体信息（影响字形细节，不影响能否运行）"
# 注意：此处不可用 grep -q —— 命中即退会让上游 fc-list 收到 SIGPIPE，
# 在 set -o pipefail 下导致整条管道误判为失败。读完整个流再重定向。
if command -v fc-list >/dev/null 2>&1 && fc-list 2>/dev/null | grep -i 'Noto Serif CJK' >/dev/null; then
  ok "检测到思源宋体（Noto Serif CJK SC）"
else
  echo "  ⚠ 未检测到思源 CJK 字体；中文不会乱码，但字形/排版细节会与开发环境不同"
  echo "    macOS 安装：brew install --cask font-noto-cjk font-noto-sans-mono-cjk-sc"
fi

info "15/34 回写保真：改一个字不能把 **加粗** 洗掉"
# 这一条是 §26.3 那个 bug 的回归哨兵。八种情形在 tests/rewrite.test.mjs 里逐条断言，
# 这里再跑一次是因为它属于"用户最常做的动作"，值得在验收脚本里单独可见。
if node --test tests/rewrite.test.mjs >/dev/null 2>&1; then
  ok "8 项保真用例全过（粗体 / 链接 / 行内码 / 列表 / 表格 / 引用 / 跨标记 / 再解析）"
else
  echo "  ✗ 回写保真用例失败，跑 node --test tests/rewrite.test.mjs 看详情"; exit 1
fi
# 端到端再走一次真实往返：改一个字 → 标记还在 → 还能渲染
RT_IN='.verify/roundtrip.md'
printf '这一段有**加粗**和[链接](https://x.com)，还有个`code`。\n' > "$RT_IN"
RT_OUT=$(node -e "
const {parseMarkdown}=require('./dist/parser');
const {rewriteBlock}=require('./dist/rewrite');
const fs=require('fs');
const src=fs.readFileSync('$RT_IN','utf8');
const b=parseMarkdown(src,'x.md').blocks[0];
const r=rewriteBlock(src,b,'这一段有加粗和链接，还有个code吧。');
if(r.rewritten){console.error('不该整段重写');process.exit(1)}
if(!/\*\*加粗\*\*/.test(r.markdown)||!/\[链接\]\(https:\/\/x\.com\)/.test(r.markdown)||!/\`code\`/.test(r.markdown)){
  console.error('标记丢了：'+r.markdown);process.exit(1)}
process.stdout.write(r.markdown);
") || { echo "  ✗ 真实往返失败"; exit 1; }
echo "    $RT_OUT"

info "16/34 A1 内容正确性（表格拆页列宽/续号/超高拒绝/图文/图例/脚注诊断）"
if node -e '
const { loadTheme } = require("./dist/compiler");
const { parseMarkdown } = require("./dist/parser");
const { annotateAll } = require("./dist/annotator");
const L = require("./dist/layout");
const t = loadTheme("editorial");
// 超高标题必须明确拒绝，错误带四要素
let refused = false;
try { L.buildPlan(annotateAll(parseMarkdown("# " + "长标题".repeat(300)).blocks), t); }
catch (e) { refused = e.code === "LAYOUT_OVERFLOW" && e.detail.estimated > e.detail.usable && !!e.detail.suggestion; }
if (!refused) process.exit(1);
// 未定义脚注产出诊断
const ir = parseMarkdown("正文[^x]。\n");
if (!(ir.diagnostics || []).some((d) => d.rule === "FN-001")) process.exit(2);
// 宽表诊断函数存在
if (typeof L.wideTableDiagnosis !== "function") process.exit(3);
' ; then ok "A1 超高拒绝+脚注诊断+宽表诊断"; else echo "  ✗ A1 内容正确性验收失败"; exit 1; fi

info "17/34 A2 视觉正确性（统一宽度模型/长标题降档）"
if node -e '
const { titleScaleFor } = require("./dist/metrics");
const { loadTheme } = require("./dist/compiler");
const t = loadTheme("editorial");
const cw = t.canvas.width - t.space.cardPadding * 2;
const size = t.type.scale[5];
if (titleScaleFor("短标题", size, cw).scale !== 1) process.exit(1);
if (!(titleScaleFor("长标题".repeat(20), size, cw).scale < 1)) process.exit(2);
' ; then ok "A2 短标题不降/长标题降档"; else echo "  ✗ A2 视觉正确性验收失败"; exit 1; fi

info "18/34 A3 降级策略（代码块分页+续标记）"
if node -e '
const { parseMarkdown } = require("./dist/parser");
const { annotateAll } = require("./dist/annotator");
const L = require("./dist/layout");
const { buildHTML } = require("./dist/renderer/html");
const t = require("./dist/compiler").loadTheme("editorial");
const lines = Array.from({ length: 120 }, (_, i) => "line_" + i).join("\n");
const plan = L.buildPlan(annotateAll(parseMarkdown("# 标题\n\n```\n" + lines + "\n```").blocks), t);
const cont = plan.pages.flat().some((s) => s.block.codeContinued);
if (!cont || plan.pages.length < 2) process.exit(1);
const html = plan.pages.map((p, i) => buildHTML(p, t, i + 1, plan.pages.length, 1)).join("");
if (!html.includes("代码续")) process.exit(2);
' ; then ok "A3 代码块按行分页+续标记"; else echo "  ✗ A3 降级策略验收失败"; exit 1; fi

info "19/34 A4 压力稿 + 规则化预检"
if node dist/cli.js check examples/stress.md 2>&1 | grep -q "预检：.*错误 / .*警告 / .*建议" \
  && node dist/cli.js render examples/stress.md --platform xhs -o .verify/stress-a >/dev/null 2>&1 \
  && node dist/cli.js render examples/stress.md --platform xhs -o .verify/stress-b >/dev/null 2>&1 \
  && [ "$(node scripts/hashdir.mjs .verify/stress-a)" = "$(node scripts/hashdir.mjs .verify/stress-b)" ]; then
  ok "压力稿可渲染且双次字节一致，预检报告规则化"
else
  echo "  ✗ A4 压力稿/预检验收失败"; exit 1
fi

info "20/34 v2.5.0 C1 安全边界（越权读取 / CSS 注入 / 链接协议 / XSS / 写回基线）"
if node --test tests/v250-security.test.mjs >/dev/null 2>&1; then
  ok "C1 越界字体/纸张/图片必拒 · 危险协议不生成 a · 空 baseHash 必拒 · IPv6 环回通过"
else
  echo "  ✗ C1 安全边界失败，跑 node --test tests/v250-security.test.mjs 看详情"; exit 1
fi

info "21/34 v2.5.0 C2 内容与解析正确性（封面字号 / br 估高 / 安全切句 / 行内图 / 诊断）"
if node --test tests/v250-content.test.mjs >/dev/null 2>&1; then
  ok "C2 封面标题同源 · HTML 安全切点 · 代码视觉行 · 行内图 data URI · 围栏脚注"
else
  echo "  ✗ C2 内容与解析失败，跑 node --test tests/v250-content.test.mjs 看详情"; exit 1
fi

info "22/34 v2.5.0 C3 布局同源补齐（行高 / 定义列表 / stat note / fm-nav / 拆分阈值 / plugins）"
if node --test tests/v250-layout.test.mjs >/dev/null 2>&1; then
  ok "C3 估算与实绘同源 · 术语边界拆分 · 导航扣高 · 宽表诊断用 docToken"
else
  echo "  ✗ C3 布局同源失败，跑 node --test tests/v250-layout.test.mjs 看详情"; exit 1
fi

info "23/34 v2.5.0 C4 Studio / 工程 / CI（CSP / 导出队列 / 主题定位 / 草稿 / 图表 / PDF 单文档）"
if node --test tests/v250-studio.test.mjs >/dev/null 2>&1; then
  ok "C4 CSP nonce · 导出目录唯一+FIFO 队列 · themeList 走 assetDirs · PDF 单文档"
else
  echo "  ✗ C4 Studio/工程/CI 失败，跑 node --test tests/v250-studio.test.mjs 看详情"; exit 1
fi

info "24/34 版本一致性闸门（package.json = src/version.ts = README）"
if node scripts/version-gate.mjs >/tmp/tf-version.log 2>&1; then
  cat /tmp/tf-version.log
  ok "三处版本真相源一致"
else
  cat /tmp/tf-version.log
  echo "  ✗ 版本不一致，先修 package.json / version.ts / README"; exit 1
fi

info "25/34 B1 中文图片路径/名称全链路"
if node --test tests/b1-unicode-image.test.mjs >/dev/null 2>&1; then
  ok "B1 中文/空格/全角/URL 编码矩阵 + 安全边界全过"
else
  echo "  ✗ B1 中文图片矩阵失败"; exit 1
fi

info "26/34 B2 frontmatter 与模板变量绑定"
if node --test tests/b2-frontmatter.test.mjs >/dev/null 2>&1 \
  && node dist/cli.js check examples/series-chapter.md 2>&1 | grep -q "标题：初新" ; then
  ok "B2 frontmatter 解析/绑定/模板变量/优先级全过"
else
  echo "  ✗ B2 frontmatter 验收失败"; exit 1
fi

info "27/34 B3 自动草稿 + 统一撤销重做 + 原子打开"
if node --test tests/b3-draft-undo.test.mjs >/dev/null 2>&1; then
  ok "B3 草稿恢复/放弃/撤销重做（真实浏览器）全过"
else
  echo "  ✗ B3 草稿/撤销失败"; exit 1
fi

info "28/34 B4 显式写回源文件 + 冲突检测 + 安全边界"
if node --test tests/b4-source-save.test.mjs >/dev/null 2>&1; then
  ok "B4 写回/备份/冲突拒绝/白名单全过"
else
  echo "  ✗ B4 写回源文件失败"; exit 1
fi

info "29/34 B5 导出阶段与错误码"
if node --test tests/b5-export-stage.test.mjs >/dev/null 2>&1; then
  ok "B5 阶段轮询/错误码/可复制诊断全过"
else
  echo "  ✗ B5 导出阶段失败"; exit 1
fi

info "30/34 v2.7 语法具象化（块级表单 / 文档属性 / 插入菜单）"
if node --test tests/v270-syntax-forms.test.mjs >/dev/null 2>&1; then
  ok "块级表单往返、写回不毁源码、frontmatter 面板、插入菜单全过"
else
  echo "  ✗ v2.7 语法具象化失败"; exit 1
fi

info "31/34 v3.0 内置静态资源与图片块（包内资源可达 / 图片块可换图 / 打包清单）"
if node --test tests/v300-builtin-assets.test.mjs >/dev/null 2>&1; then
  ok "内置只读根解析、模板与示例图片预览、/api/asset 越界拒绝、图片块换图、打包配置覆盖全过"
else
  echo "  ✗ v3.0 内置静态资源与图片块失败，跑 node --test tests/v300-builtin-assets.test.mjs 看详情"; exit 1
fi
if node scripts/check-pack.mjs --source >/dev/null 2>&1; then
  ok "静态资源清单与打包配置齐全（templates / examples / assets）"
else
  echo "  ✗ 静态资源清单检查失败，跑 node scripts/check-pack.mjs --source 看详情"; exit 1
fi

info "32/34 v3.0 审计 A 批：数据无损与安全收口（脚注/安全/装裱帧）"
if node --test tests/v301-security.test.mjs >/dev/null 2>&1; then
  ok "分散脚注不丢正文、Unicode ID、code 块跳过、paperCSS/MCP/__proto__、frame=plain 与 withAlpha 全过"
else
  echo "  ✗ v3.0 审计 A 批失败，跑 node --test tests/v301-security.test.mjs 看详情"; exit 1
fi

info "33/34 v3.0 审计 B/C 批：无损表单、Studio UX 与成品排版"
if node --test tests/v310-lossless-forms.test.mjs tests/v310-studio-ux.test.mjs tests/v320-typography.test.mjs tests/v300-stabilize.test.mjs >/dev/null 2>&1; then
  ok "带注释 YAML 往返、全断点大纲可达、宽模态/零请求、封面同源、h3 层级、callout/暗色代码块/@page/预警、单行图例/非环回令牌/SVG 百分比全过"
else
  echo "  ✗ v3.0 审计 B/C 批失败，分别跑对应测试文件看详情"; exit 1
fi

info "34/34 跨平台基线（页数 + 结构哈希）"
# 两把尺子（§28.3）：结构哈希跨平台必须一致，像素哈希只在同平台逐字节比。
# 这里比的是「页数 + 结构」—— 分页决策变了要立刻知道，光栅化差异不该拦人。
# 输出留下来断言内容：退出码可能被管道或脚本自身问题吞掉，绿着不等于验过
if bl=$(bash scripts/baseline.sh --check 2>&1) && printf '%s' "$bl" | grep -q "基线一致"; then
  ok "7 份文档页数与结构哈希与基线一致（tests/baseline-v2.txt）"
else
  printf '%s\n' "${bl:-（无输出）}" | tail -20
  echo "  ✗ 基线不一致，跑 bash scripts/baseline.sh --check 看差异"; exit 1
fi

printf "\n=== 全部通过 ===\n"
printf "产物在 .verify/ 下；可视化编辑器：pnpm studio → http://localhost:4321\n"
