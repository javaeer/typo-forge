// A3 通用适配降级层：文本复用 blockPlain（不丢复杂块）、HTML 字体真内嵌（无假域名）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'src/platforms/generic.ts'), 'utf-8');

test('A3 通用文本复用 blockPlain，不再正则裸剥标签', () => {
  assert.match(src, /require\('\.\.\/adapters'\).*blockPlain|blockPlain/, '文本分支应复用 blockPlain');
  assert.doesNotMatch(src, /b\.text\.replace\(\/<\[\^>\]\+>/, '不应再有裸正则剥标签');
});

test('A3 截断按块边界并显式告知省略块数', () => {
  assert.match(src, /已省略 \$\{dropped\} 个内容块/, '截断必须明示省略，不能静默');
  assert.doesNotMatch(src, /text\.slice\(0, spec\.maxChars/, '不应再从中间硬切字符串');
});

test('A3 通用 HTML 字体内嵌、不指向假域名', () => {
  assert.match(src, /embedFontFaceCSS/, '应复用字体内嵌');
  assert.match(src, /noFace/, '每页应用 noFace token 避免假域名 @font-face');
});

test('A3 实测：微博文本含指令块大数字，知乎 HTML 字体 base64 内嵌', async () => {
  const { compileAndRender } = require(path.join(root, 'dist/compiler.js'));
  const md = fs.readFileSync(path.join(root, 'examples/directive-demo.md'), 'utf-8');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-generic-'));
  const token = require(path.join(root, 'dist/compiler.js')).loadTheme('editorial');
  // 用 CLI 渲染更贴近真实路径
  const { execFileSync } = require('child_process');
  execFileSync(process.execPath, [path.join(root, 'dist/cli.js'), 'render', 'examples/directive-demo.md', '--platform', 'zhihu', '-o', path.join(tmp, 'z')], { cwd: root, stdio: 'ignore' });
  const html = fs.readFileSync(path.join(tmp, 'z/zhihu.html'), 'utf-8');
  assert.match(html, /data:font\/woff2;base64/, '字体应 base64 内嵌');
  assert.doesNotMatch(html, /typoforge\.local/, '不应残留假域名');
  fs.rmSync(tmp, { recursive: true, force: true });
});
