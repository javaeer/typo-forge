#!/usr/bin/env bash
# F3 覆盖率报告：用 Node 内置 V8 coverage，不引入新依赖。
# 只生成报告不卡阈值——先看关键路径缺口，稳定后再设门槛。
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="coverage"
rm -rf "$OUT"
mkdir -p "$OUT"
echo "跑测试并采集 V8 coverage → $OUT"
NODE_V8_COVERAGE="$OUT/raw" node --test tests/*.test.mjs >/dev/null 2>&1 || true
# V8 原始 JSON 已是结构化覆盖率；汇总每个 src 文件的已覆盖行数占比。
node - <<'NODE'
const fs = require('fs'), path = require('path');
const dir = 'coverage/raw';
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
let merged = new Map();
for (const f of files) {
  let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
  for (const e of j.result || []) {
    const url = e.url || '';
    if (!url.includes('/typo-forge/dist/') || !url.endsWith('.js')) continue;
    const name = path.basename(url, '.js');
    const cov = e.functions?.flatMap(fn => fn.ranges) || [];
    // V8 range 是对象 {startOffset, endOffset, count}，不是数组
    const covered = cov.filter(r => (r.count ?? r[2] ?? 0) > 0).length;
    const cur = merged.get(name) || { covered: 0, total: 0 };
    cur.covered += covered; cur.total += cov.length;
    merged.set(name, cur);
  }
}
const rows = [...merged.entries()].map(([name, c]) => ({ name, ranges: c.total, covered: c.covered, pct: c.total ? Math.round(c.covered / c.total * 100) : 0 }));
rows.sort((a, b) => a.pct - b.pct);
console.log('\n模块覆盖率（V8 函数区间，仅供参考，不代表分支覆盖）：');
console.table(rows.slice(0, 20));
fs.writeFileSync('coverage/summary.json', JSON.stringify(rows, null, 2));
console.log('完整摘要 → coverage/summary.json');
NODE
