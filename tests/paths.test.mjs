// 资源根测试：全局安装后主题/品牌/插件从包里找，而不是从 cwd 找
//
// 这一组守的是「装完能用」的后半句。
// v1.0 的真实事故：npm i -g 之后在任意目录跑，内置主题一个都看不到 ——
//   $ typoforge doctor
//     ✗ 主题  设计模板 0 套，量产 0 套
//   $ typoforge render a.md
//     出错：找不到主题：editorial
// 根因是 7 处资源查找都写死 process.cwd()。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());

const { packageRoot, assetDirs, resolveAsset } = require('../dist/paths');
const { loadTheme } = require('../dist/compiler');
const { listThemes, listBrands, loadBrand } = require('../dist/ecosystem');

test('资源根：packageRoot 指向仓库根（dist 的上一级）', () => {
  assert.equal(packageRoot(), ROOT);
});

test('资源根：themes 候选目录能命中内置主题', () => {
  const dirs = assetDirs('themes');
  assert.ok(dirs.length > 0, '至少应有一个 themes 目录');
  const hit = resolveAsset('themes', 'editorial.json');
  assert.ok(hit, 'editorial.json 应可解析');
  assert.equal(fs.existsSync(hit), true);
});

test('资源根：cwd 优先于包内置（用户可覆盖）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-paths-'));
  const old = process.cwd();
  try {
    fs.mkdirSync(path.join(tmp, 'themes'));
    fs.writeFileSync(
      path.join(tmp, 'themes', 'mine.json'),
      JSON.stringify({ id: 'mine', name: '我的主题' })
    );
    process.chdir(tmp);
    const dirs = assetDirs('themes');
    // 比 realpath 而不是比字符串：macOS 的 tmpdir 是 /var/folders/...，
    // 而 process.cwd() 走 getcwd() 拿到的是物理路径 /private/var/folders/...，
    // 同一个目录两种写法。这条用例要证明的是「cwd 排第一」，不是「字符串长什么样」。
    assert.equal(
      fs.realpathSync(dirs[0]),
      fs.realpathSync(path.join(tmp, 'themes')),
      'cwd 的 themes 必须排第一'
    );
    assert.ok(resolveAsset('themes', 'mine.json'), '应命中用户自己的主题');
    // 同时内置主题仍然可达（第二个候选目录）
    assert.ok(resolveAsset('themes', 'editorial.json'), '内置主题不能被用户目录挡住');
  } finally {
    process.chdir(old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('资源根：loadTheme 在任意 cwd 下都能加载内置主题', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-cwd-'));
  const old = process.cwd();
  try {
    process.chdir(tmp); // 一个没有 themes/ 的空目录
    const t = loadTheme('editorial');
    assert.equal(t.id, 'editorial');
  } finally {
    process.chdir(old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('资源根：品牌与主题在空 cwd 下仍可枚举', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-enum-'));
  const old = process.cwd();
  try {
    process.chdir(tmp);
    assert.ok(listThemes().length >= 9, `内置主题应 ≥ 9，实际 ${listThemes().length}`);
    assert.ok(listBrands().length >= 6, `内置品牌应 ≥ 6，实际 ${listBrands().length}`);
    const b = loadBrand('nova');
    assert.equal(b.id, 'nova');
  } finally {
    process.chdir(old);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('资源根：CLI 在空 cwd 下能列出主题（端到端）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-cli-'));
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'dist', 'cli.js'), 'themes'], {
      cwd: tmp,
      encoding: 'utf-8',
    });
    assert.match(out, /设计模板/, '应打印模板分组');
    assert.match(out, /editorial/, '应包含 editorial');
    assert.ok(!/量产主题/.test(out), '量产主题库存已移除，不应再出现');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('资源根：doctor 在空 cwd 下主题一项为通过', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-doc-'));
  try {
    // 用 spawnSync 而不是 execFileSync：doctor 只要有**任何**一项异常（比如这台机器没装浏览器）
    // 就以非零码退出，execFileSync 会直接抛——于是这条本该只验"主题"的用例，
    // 变成了"必须装好了浏览器"，在 CI 与干净的机器上必挂。
    // 这是 v0.6 起 13 次 CI 全红的直接原因（test job 故意不装浏览器）。
    const r = spawnSync(process.execPath, [path.join(ROOT, 'dist', 'cli.js'), 'doctor'], {
      cwd: tmp,
      encoding: 'utf-8',
    });
    const out = r.stdout || '';
    const line = out.split('\n').find((l) => l.includes('主题')) || '';
    assert.match(line, /✓/, `主题一项应通过，实际：${line.trim()}`);
    assert.match(line, /设计模板 \d+ 套/, `应报出模板数量，实际：${line.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
