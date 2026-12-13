// 「不变量三：失败必须可见」的机器化（施工图 §27）
//
// 这两组用例守的不是某个功能，而是"沉默"这件事本身：
//   1. 支持矩阵三处同源 —— 文档、CLI、Studio 读的是同一份数据
//   2. 空 catch 必须说明理由 —— 吞掉异常是最常见的静默降级
//
// 它们都很便宜，但能把一条道德约束变成 CI 能查的东西。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const { SUPPORT, supportTable, supportSummary, supportLines } = require(path.join(ROOT, 'dist/support.js'));

test('支持矩阵：每一行都必须有状态与说明，不许留空挡', () => {
  for (const r of SUPPORT) {
    assert.ok(r.syntax && r.syntax.length > 1, '语法列不能空');
    assert.ok(['full', 'partial', 'none'].includes(r.status), `状态非法：${r.status}`);
    // 「有限制」不写限制等于「完整」—— 等于骗人
    if (r.status === 'partial') assert.ok(r.note && r.note.length > 3, `${r.syntax} 是有限制，但没写限制是什么`);
    if (r.status === 'none') assert.ok(r.note && r.note.length > 3, `${r.syntax} 不支持，但没说为什么/怎么办`);
  }
});

test('README 里的表格与 src/support.ts 逐字一致（防两本账）', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8');
  const m = readme.match(/<!-- support-table:begin -->\n([\s\S]*?)\n<!-- support-table:end -->/);
  assert.ok(m, 'README 缺少 support-table 标记块');
  assert.equal(m[1].trim(), supportTable().trim(), 'README 的支持矩阵与代码不一致：改代码后用 node -e "process.stdout.write(require(\'./dist/support\').supportTable())" 重新生成');
});

test('supportSummary / supportLines 与 SUPPORT 自洽', () => {
  const s = supportSummary();
  assert.equal(s.total, SUPPORT.length);
  assert.equal(s.full + s.partial + s.none, s.total);
  const lines = supportLines();
  // 只列"有限制/不支持"，完整支持的不刷屏
  assert.equal(lines.length, 1 + s.partial + s.none);
});

test('空 catch 必须带理由：吞异常可以，但要说明为什么安全', () => {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) files.push(p);
    }
  };
  walk(path.join(ROOT, 'src'));

  const findings = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf-8');
    // 只抓单层、无嵌套大括号的 catch（本仓库全部如此；真有嵌套要人工看过再放进来）
    const re = /catch\s*(?:\([^)]*\))?\s*\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(src))) {
      const body = m[1].trim();
      if (!body) {
        findings.push(`${path.relative(ROOT, f)}：空 catch{}`);
        continue;
      }
      const onlyComment = /^(\/\/[^\n]*|\/\*[\s\S]*?\*\/)$/.test(body);
      if (onlyComment && body.replace(/[/*\s]/g, '').length < 6) {
        findings.push(`${path.relative(ROOT, f)}：catch 里只有一句没有信息量的注释`);
      }
    }
  }
  assert.deepEqual(findings, [], '这些地方在静默吞异常，请补一句为什么安全，或改成 console.warn/throw');
});

test('直接返回空值当失败的地方要有告警通道（抽查三处关键路径）', () => {
  // 三条"降级但不许出声"的路径：字体清单缺失、缺字、未闭合指令块
  const subsets = fs.readFileSync(path.join(ROOT, 'src/design/subsets.ts'), 'utf-8');
  assert.match(subsets, /fontManifest\(\): SubsetManifest \| null/, '字体清单缺失返回 null 是允许的');
  // 但渲染器必须把"字体没加载上"喊出来
  const renderer = fs.readFileSync(path.join(ROOT, 'src/renderer.ts'), 'utf-8');
  assert.match(renderer, /checkFontStatus/, '渲染层必须有字形加载体检');
  assert.match(renderer, /console\.warn/, '体检失败必须告警');
  // 缺字必须有出口（check 命令里报出来）
  const cli = fs.readFileSync(path.join(ROOT, 'src/cli.ts'), 'utf-8');
  assert.match(cli, /missingChars/, 'check 必须报告缺字');
});
