// 脚本可移植性守卫（施工图 §30.2.2）
//
// 起因是一个只在 macOS 上炸的 bug：
//   scripts/baseline.sh: line 71: label?: unbound variable
// 那一行是 echo "✓ 基线一致（… · $label）" —— 变量后面紧跟一个全角右括号。
// macOS runner 的 LANG 未设、locale 退化为 C，bash 于是把 0x80 以上的字节
// 当成合法的标识符字符，`$label）` 被读成变量 `label?`，set -u 立即报未定义。
//
// Linux 上同样的脚本一切正常（locale 是 UTF-8，多字节字符不参与标识符），
// 所以这个错误在本地跑一万次也发现不了 —— 是"三平台 CI"给出的第一条真价值。
//
// 规则很简单：**变量必须写大括号**，只要它后面紧跟非 ASCII 字符就是隐患。
// 这条规则不依赖 locale，也不需要对 bash 的解析细节做任何假设。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function scriptFiles() {
  const out = [];
  const scripts = path.join(ROOT, 'scripts');
  if (fs.existsSync(scripts)) {
    for (const f of fs.readdirSync(scripts)) {
      if (f.endsWith('.sh')) out.push(path.join('scripts', f));
    }
  }
  const wf = path.join(ROOT, '.github', 'workflows');
  if (fs.existsSync(wf)) {
    for (const f of fs.readdirSync(wf)) {
      if (f.endsWith('.yml') || f.endsWith('.yaml')) out.push(path.join('.github', 'workflows', f));
    }
  }
  return out;
}

const FILES = scriptFiles();

test('shell 脚本与 workflow 里，变量后面紧跟中文时必须加大括号', () => {
  const re = /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/g;
  const bad = [];
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf-8');
    src.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(re)) {
        bad.push(`${f}:${i + 1}  ${m[0]}  ←  ${line.trim().slice(0, 80)}`);
      }
    });
  }
  assert.deepStrictEqual(
    bad,
    [],
    '这些变量在 C locale 下会被读成别的名字（macOS runner 就是 C locale）：\n  ' + bad.join('\n  ')
  );
});

test('CI 里 macOS 步骤不能用 Linux 才有的 timeout', () => {
  // macOS 没有 coreutils 的 timeout，`timeout 180 …` 只会得到 "command not found"。
  const src = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf-8');
  // 按 step 切块：缩进 6 个空格的 "- " 是 step 的起点
  const blocks = src.split(/\n(?=      - )/);
  const bad = [];
  for (const b of blocks) {
    if (!/if:\s*runner\.os\s*==\s*'macOS'/.test(b)) continue;
    b.split('\n').forEach((line, i) => {
      if (/(^|\s)timeout\s+\d+/.test(line)) bad.push(line.trim());
    });
  }
  assert.deepStrictEqual(bad, [], 'macOS 步骤里出现了 timeout：\n  ' + bad.join('\n  '));
});

test('基线校验必须断言"真的比过"，不能只看退出码', () => {
  // 教训：macOS 上 baseline.sh 死在最后一行 echo 上，退出码没传到 step，
  // 于是 CI 绿着、检查其实没跑完。绿不等于验过。
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf-8');
  assert.match(ci, /grep -q ['"]?基线一致/, 'CI 的基线步骤没有断言输出内容');
  const verify = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.sh'), 'utf-8');
  assert.match(verify, /基线一致/, 'verify.sh 第 16 步没有断言输出内容');
});
