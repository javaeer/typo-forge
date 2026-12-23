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

DOCS=(demo markdown-demo all image-demo directive-demo chart-demo series-chapter)
PLATFORM="${TYPEFORGE_BASELINE_PLATFORM:-xhs}"
THEME="${TYPEFORGE_BASELINE_THEME:-editorial}"
OUT=".baseline"
BASEFILE="tests/baseline-v2.txt"

# 失败必须说清楚「哪一步、为什么」。
# 早先这里写的是 `node dist/cli.js render … >/dev/null 2>&1`，渲染一挂脚本就被 set -e 带走，
# 终端上只剩一个 exit 1 —— CI 上排查了一整轮才定位到"某份文档渲染失败"。
# 这正是 §27 要消灭的静默降级，只不过发生在自己的工具里。
fail() {
  printf '\xe2\x9c\x97 %s\n' "$*" >&2
  exit 1
}

[ -d dist ] || fail "先跑 npm run build"
rm -rf "$OUT"
mkdir -p "$OUT"
trap 'rm -rf "$OUT"' EXIT

rows=""
for d in "${DOCS[@]}"; do
  dir="$OUT/$d"
  log="$OUT/$d.log"
  # 渲染输出留在 log 里：成功时丢弃，失败时贴出来
  if ! node dist/cli.js render "examples/$d.md" --platform "$PLATFORM" --theme "$THEME" -o "$dir" >"$log" 2>&1; then
    echo "----- examples/$d.md 渲染输出 -----" >&2
    tail -n 40 "$log" >&2
    echo "----------------------------------" >&2
    fail "渲染失败：examples/${d}.md（平台 ${PLATFORM} / 主题 ${THEME}）"
  fi
  # 两个哈希脚本都可能失败；不用 `read <<<` 掩盖退出码
  hd=$(node scripts/hashdir.mjs "$dir") || fail "hashdir 失败：$d"
  shs=$(node scripts/plan-hash.mjs "examples/$d.md" --theme "$THEME") || fail "plan-hash 失败：$d"
  [ -n "$hd" ] || fail "hashdir 没有输出：$d"
  [ -n "$shs" ] || fail "plan-hash 没有输出：$d"

  ph=${hd%% *}
  pages=${hd##* }
  sh_h=${shs%% *}
  rows="${rows}${d}|${pages}|${sh_h}|${ph}"$'\n'
  printf '  · %-16s %2s 页\n' "$d" "$pages" >&2
done
rows="$(printf '%s' "$rows" | sed '/^$/d')"
printf '%s\n' "$rows"

case "${1:-}" in
  --check)
    [ -f "$BASEFILE" ] || fail "缺少 ${BASEFILE}，先跑 --write"
    # 结构层永远要比；像素层只在显式要求时比（同平台逐字节）
    cutf=1,2,3
    label="页数+结构"
    if [ "${2:-}" = "--pixels" ]; then cutf=1,2,3,4; label="页数+结构+像素"; fi
    if diff -u <(cut -d'|' -f"$cutf" "$BASEFILE") <(printf '%s' "$rows" | cut -d'|' -f"$cutf") >/tmp/baseline.diff 2>&1; then
      echo "✓ 基线一致（${#DOCS[@]} 份文档 · ${PLATFORM}/${THEME} · ${label}）"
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
