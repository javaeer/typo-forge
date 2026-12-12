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

info "1/6 环境检查"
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

info "2/6 安装依赖"
pnpm install --frozen-lockfile 2>/dev/null || pnpm install

info "3/6 编译"
pnpm build
ok "编译通过"

info "4/6 浏览器可用性"
if node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1; then
  ok "Chromium 可用"
else
  echo "  未发现可用 Chromium，执行 playwright install chromium..."
  pnpm exec playwright install chromium
  node dist/cli.js render examples/demo.md --platform xhs -o .verify/probe >/dev/null 2>&1
  ok "Chromium 安装并验证通过"
fi

info "5/6 自检 + 图表引擎"
node dist/cli.js selftest
node dist/cli.js chart check examples/chart-demo.md

info "6/6 四平台双次渲染确定性（含图表的 chart-demo）"
rm -rf .verify
mkdir -p .verify
for p in xhs wechat x pdf; do
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-a" >/dev/null 2>&1
  node dist/cli.js render examples/chart-demo.md --platform "$p" -o ".verify/$p-b" >/dev/null 2>&1
  ha=$(hash_dir ".verify/$p-a"); hb=$(hash_dir ".verify/$p-b")
  if [ "$ha" = "$hb" ]; then ok "$p 双次渲染字节一致 ($ha)"; else echo "  ✗ $p 哈希不一致"; exit 1; fi
done

info "字体检查（影响字形度量与跨机哈希，不影响能否运行）"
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
