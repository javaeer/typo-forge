#!/usr/bin/env bash
# 构建期字体子集生成 —— 维护者用，用户永远不需要跑（产物已提交进 assets/fonts/）
#
# 为什么不是运行时：运行时子集化要 python3 + fonttools 或 wasm 包，
# 前者破坏「零运行时依赖」的卖点，后者在受限网络下装不上（实测 EALLOWREMOTE）。
# 把 pyftsubset 放到构建期，用户机器只需要读现成的 woff2。
#
# 用法：
#   bash scripts/build-fonts.sh              # 全量重建 5 个字面
#   bash scripts/build-fonts.sh serif-400    # 只重建指定字面（改 charset 时必须全量）
#
# 依赖：python3 + fonttools（pip install fonttools brotli）+ fontconfig（fc-match）
set -euo pipefail
cd "$(dirname "$0")/.."

ok()   { printf "  ✓ %s\n" "$1"; }
die()  { printf "  ✗ %s\n" "$1" >&2; exit 1; }

if ! command -v python3 >/dev/null 2>&1; then
  die "需要 python3（本脚本只在维护者机器上跑，不影响用户）"
fi
python3 -c "import fontTools" 2>/dev/null || die "需要 fonttools：pip install fonttools brotli"
python3 -c "import brotli" 2>/dev/null || die "woff2 需要 brotli：pip install brotli"
command -v pyftsubset >/dev/null 2>&1 || die "找不到 pyftsubset（随 fonttools 安装）"
command -v fc-match >/dev/null 2>&1 || die "找不到 fc-match：装 fontconfig"

# 源字体：Noto CJK（SIL OFL 1.1，见 assets/fonts/LICENSE-Noto.txt）
# 缺字体时给出可执行的补救命令，而不是让 pyftsubset 抛一句看不懂的错
MISSING=0
for q in "Noto Serif CJK SC" "Noto Sans CJK SC" "Noto Sans Mono"; do
  f=$(fc-match -f '%{file}' "$q" 2>/dev/null || true)
  case "$f" in
    *Noto*CJK*.ttc|*Noto*Mono*.ttf|*noto*CJK*) : ;;
    *) echo "  ⚠ 未找到 ${q}（fc-match 得到：${f}）"; MISSING=1 ;;
  esac
done
if [ "$MISSING" = "1" ]; then
  cat <<'EOF'
  安装源字体后重试：
    Debian/Ubuntu: apt-get install fonts-noto-cjk fonts-noto-core
    macOS:         brew install --cask font-noto-cjk font-noto-sans-mono-cjk-sc
EOF
  exit 1
fi

args=()
for id in "$@"; do args+=(--only "$id"); done

echo "生成字号子集 → assets/fonts/"
python3 scripts/build-fonts.py "${args[@]}"

ok "字体子集就绪"
echo "  提示：charset.txt 变了就必须全量重建（各字面的字集必须完全一致，否则同一文档在不同字重下覆盖率不同）"
