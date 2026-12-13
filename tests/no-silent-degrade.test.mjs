// §27.2 静默降级扫描（不变量三的机器化版本）
//
// 思路：不猜语义，只强制登记。
//   src/ 里每一个 catch 块的正文，必须满足三者之一：
//     ① 抛错        —— 让上层知道
//     ② 调 warn     —— 走统一告警通道，用户看得见
//     ③ 以 `静默：` 开头的注释说明为什么这里可以不吭声
//   三者都没有 = 悄悄吞掉错误 = 失败。
//
// 为什么不做"检测返回 null 就算降级"那种智能判断：
// 探测类代码（找浏览器、找字体、试路径）天然要静默失败，静态判据只会产出
// 一堆需要人肉豁免的假阳性，最后没人看。强制写一行理由，成本低、拦得住新增。
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve('src');

// 从 catch 的 `{` 开始，找配对 `}`；跳过字符串与注释，避免 `'{'` 把计数带偏
function blockOf(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(openIdx + 1, i); }
  }
  return src.slice(openIdx + 1);
}

function lineOf(src, idx) {
  return src.slice(0, idx).split('\n').length;
}

const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.ts'));
const findings = [];

for (const f of files) {
  const src = fs.readFileSync(path.join(SRC, f), 'utf-8');
  const re = /\}\s*catch\s*(?:\([^)]*\))?\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const open = src.indexOf('{', m.index + 1);
    const body = blockOf(src, open);
    // 四条可见通道 + 一条登记通道。toast/setStatus 是 Studio 前端给用户看的告警，
    // 与 CLI 的 warn() 同级，不能因为不在同一个函数里就当成静默。
    const ok =
      /\bthrow\b/.test(body) ||
      /\bwarn(?:Once)?\s*\(/.test(body) ||
      /\b(?:console\.(?:warn|error)|toast|setStatus)\s*\(/.test(body) ||
      /静默[:：]/.test(body);
    if (!ok) findings.push({ file: f, line: lineOf(src, m.index), body: body.trim().replace(/\s+/g, ' ').slice(0, 90) });
  }
}

test('每个 catch 要么 throw、要么 warn、要么写明「静默：」理由', () => {
  assert.deepStrictEqual(
    findings,
    [],
    '以下 catch 悄悄吞掉了错误，请补 warn() 或一行 `静默：<理由>` 注释：\n' +
      findings.map((x) => `  src/${x.file}:${x.line}  { ${x.body} }`).join('\n'),
  );
});

test('扫描本身有效：能识别出没登记的 catch', () => {
  const probe = `function f(){ try { a() } catch (e) { return null } }`;
  const open = probe.indexOf('{', probe.indexOf('catch'));
  const body = blockOf(probe, open);
  assert.ok(!/\bthrow\b/.test(body) && !/静默[:：]/.test(body), '探针样本应被判为静默');
  const good = `function f(){ try { a() } catch (e) { /* 静默：探测失败即视为不存在 */ return null } }`;
  const open2 = good.indexOf('{', good.indexOf('catch'));
  assert.ok(/静默[:：]/.test(blockOf(good, open2)), '登记过的样本应通过');
});

test('每一条降级告警都带 ⚠（用户能一眼看见，而不是埋在日志里）', () => {
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(SRC, f), 'utf-8');
    const re = /console\.warn\(\s*[`'"]([^`'"]*)/g;
    let m;
    while ((m = re.exec(src))) {
      if (!m[1].includes('⚠')) bad.push(`src/${f}:${lineOf(src, m.index)}  ${m[1].slice(0, 60)}`);
    }
  }
  assert.deepStrictEqual(bad, [], '这些告警没有 ⚠ 标记，和普通日志混在一起就等于没告警：\n  ' + bad.join('\n  '));
});
