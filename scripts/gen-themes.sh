#!/usr/bin/env bash
# 主题量产：一行命令生成 200 套主题（施工图 §4.4 / M4 验收）
# 用法：bash scripts/gen-themes.sh [输出目录，默认 themes/generated]
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="${1:-themes/generated}"
echo "=== 主题量产：10 色相 × 4 原型 × 5 密度 = 200 套 ==="
echo "输出目录：$OUT"

node -e "
const {generateThemes}=require('./dist/design/factory');
const {validateTheme}=require('./dist/ecosystem');
const fs=require('fs');
const out=process.argv[1];
const r=generateThemes(out);
console.log('  计划生成:',r.total);
console.log('  成功写入:',r.written.length);
console.log('  对比度自动调整:',r.contrastAdjusted);
console.log('  非法主题:',r.invalid.length);
if(r.invalid.length){console.error('非法详情:',r.invalid.slice(0,5));process.exit(1)}
if(r.total!==200||r.written.length!==200){console.error('数量不符，应为200');process.exit(1)}
// 逐套校验（验收标准：全部通过 validateTheme）
let bad=0;
for(const f of r.written){
  const t=JSON.parse(fs.readFileSync(f,'utf-8'));
  const errs=validateTheme(t);
  if(errs.length){console.error('  ✗',t.id,errs);bad++}
}
console.log('  逐套契约校验:',bad===0?'✓ 200/200 通过':'✗ '+bad+' 套失败');
if(bad)process.exit(1);
" "$OUT"

echo ""
echo "=== 抽样确定性验证（10 套双次渲染哈希）==="
# 注意：head 会让上游 find | sort 收到 SIGPIPE，pipefail 下命令替换返回非零，
# set -e 会静默退出（与 verify.sh 的 grep -q 同一类陷阱），故加 || true
SAMPLE=$(find "$OUT" -name 't-h*.json' | sort | head -10 || true)
ok=0; fail=0
for tf in $SAMPLE; do
  id=$(basename "$tf" .json)
  node dist/cli.js render examples/demo.md --theme "$tf" --platform xhs -o ".gen-a-$id" >/dev/null 2>&1
  node dist/cli.js render examples/demo.md --theme "$tf" --platform xhs -o ".gen-b-$id" >/dev/null 2>&1
  ha=$(find ".gen-a-$id" -type f ! -name manifest.json | sort | while read -r f; do sha256sum "$f" | cut -d' ' -f1; done | sha256sum | cut -d' ' -f1)
  hb=$(find ".gen-b-$id" -type f ! -name manifest.json | sort | while read -r f; do sha256sum "$f" | cut -d' ' -f1; done | sha256sum | cut -d' ' -f1)
  if [ "$ha" = "$hb" ]; then ok=$((ok+1)); else fail=$((fail+1)); echo "  ✗ $id"; fi
  rm -rf ".gen-a-$id" ".gen-b-$id"
done
if [ "$fail" -eq 0 ]; then echo "  双次渲染一致：$ok/10 ✓"; else echo "  双次渲染一致：$ok/10 ✗（$fail 套不一致）"; fi
[ "$fail" -eq 0 ] || exit 1

echo ""
echo "=== 量产完成 ==="
echo "200 套主题已生成于 $OUT/，全部通过契约校验与确定性抽查。"
