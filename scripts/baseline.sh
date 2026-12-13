#!/usr/bin/env bash
# 基线哈希（施工图 §28.3 / §30：跨平台哈希验证）
#
# 用法：
#   bash scripts/baseline.sh            # 打印当前基线表
#   bash scripts/baseline.sh --check    # 比对「页数 + 结构哈希」，不一致则失败（跨平台安全）
#   bash scripts/baseline.sh --check --pixels
#                                       # 额外比对像素哈希（仅同平台有意义，CI 里不要用）
#   bash scripts/baseline.sh --write    # 重新写入 tests/baseline-v2.txt（仅限有意重定）
#
# 两把尺子（见 docs/施工图-v2.md §28.3）：
#   结构哈希 planHash —— 纯 JS 算出的分页/坐标，三平台必须一致 → CI 三平台都跑
#   像素哈希 pixelHash —— 经过光栅化，同平台逐字节一致；跨平台差异属正常，不参与 CI 判定
set -euo pipefail
cd "$(dirname "$0")/.."

DOCS=(demo markdown-demo all image-demo directive-demo chart-demo)
PLATFORM="${TYPEFORGE_BASELINE_PLATFORM:-xhs}"
THEME="${TYPEFORGE_BASELINE_THEME:-editorial}"
OUT=".baseline"
BASEFILE="tests/baseline-v2.txt"

[ -d dist ] || { echo "✗ 先跑 npm run build" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT"
trap 'rm -rf "$OUT"' EXIT

rows=""
for d in "${DOCS[@]}"; do
  dir="$OUT/$d"
  node dist/cli.js render "examples/$d.md" --platform "$PLATFORM" --theme "$THEME" -o "$dir" >/dev/null 2>&1
  read -r ph pages <<< "$(node scripts/hashdir.mjs "$dir")"
  read -r sh _ <<< "$(node scripts/plan-hash.mjs "examples/$d.md" --theme "$THEME")"
  rows="${rows}${d}|${pages}|${sh}|${ph}"$'\n'
done
rows="$(printf '%s' "$rows" | sed '/^$/d')"
printf '%s\n' "$rows"

case "${1:-}" in
  --check)
    [ -f "$BASEFILE" ] || { echo "✗ 缺少 $BASEFILE，先跑 --write" >&2; exit 1; }
    # 结构层永远要比；像素层只在显式要求时比（同平台逐字节）
    cutf=1,2,3
    label="页数+结构"
    if [ "${2:-}" = "--pixels" ]; then cutf=1,2,3,4; label="页数+结构+像素"; fi
    if diff -u <(cut -d'|' -f"$cutf" "$BASEFILE") <(printf '%s' "$rows" | cut -d'|' -f"$cutf") >/tmp/baseline.diff 2>&1; then
      echo "✓ 基线一致（${#DOCS[@]} 份文档 · $PLATFORM/$THEME · $label）"
    else
      echo "✗ 基线不一致：" >&2
      cat /tmp/baseline.diff >&2
      echo "" >&2
      echo "  格式：文档|页数|结构哈希|像素哈希" >&2
      echo "  页数或结构哈希变了 → 分页逻辑变了，先查原因，不要直接重定基线。" >&2
      echo "  只有像素哈希变了（同平台）→ 查渲染通路；跨平台出现属正常。" >&2
      exit 1
    fi
    ;;
  --write)
    printf '%s\n' "$rows" > "$BASEFILE"
    echo "✓ 已写入 $BASEFILE"
    ;;
esac
