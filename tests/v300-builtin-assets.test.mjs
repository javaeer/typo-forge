// v3.0 内置静态资源与图片块修复守门测试
//
// 背景（客户反馈）：包里有 templates/assets/notebook.svg，但 Studio 里点开「图文手账」模板
// 整页 500「图片路径越界」；插入菜单里的图片块指向不存在的 ./assets/x.png；图片块表单
// 没有换图入口 —— 结论不是「静态资源没打进包」，而是「打进包了却读不到」。
// 这份测试把三件事钉死：内置只读根可达、越界仍被拒、图片块能换图。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer, setStudioRoot } from '../dist/studio.js';
import { resolveImageFile, compileToPlan, loadTheme } from '../dist/compiler.js';
import { builtinAssetDirs, packageRoot } from '../dist/paths.js';
import { parseMarkdown } from '../dist/parser.js';
import { formOf, validateForm, applyForm, renderFormSource } from '../dist/block-forms.js';
import { MD_BLOCK_SNIPPETS } from '../dist/blocks-edit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-v300-'));

async function withStudio(fn) {
  setStudioRoot(tmpRoot);
  const { server, listen } = createStudioServer();
  const port = await listen(0);
  try {
    return await fn(`http://127.0.0.1:${port}`, port);
  } finally {
    server.close();
  }
}

const post = async (base, p, body) => {
  const r = await fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};

test('打包配置与内置静态资源清单齐全', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  for (const f of ['templates', 'examples', 'assets']) {
    assert.ok(pkg.files.includes(f), `package.json files 缺 ${f}`);
    assert.ok(pkg.build.files.includes(`${f}/**/*`), `electron-builder files 缺 ${f}/**/*`);
  }
  for (const rel of ['templates/assets/notebook.svg', 'examples/assets/story-cover.svg', 'templates/assets/placeholder-image.svg']) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `缺少内置静态资源：${rel}`);
  }
  const dirs = builtinAssetDirs();
  assert.ok(dirs.includes(path.join(packageRoot(), 'templates')));
  assert.ok(dirs.includes(path.join(packageRoot(), 'examples')));
  assert.ok(dirs.includes(path.join(packageRoot(), 'assets')));
});

test('模板与示例里引用的每张图片，在空白工作根下都能解析（内置只读根兜底）', () => {
  const files = [
    ...fs.readdirSync(path.join(ROOT, 'templates')).filter((f) => f.endsWith('.md')).map((f) => path.join(ROOT, 'templates', f)),
    ...fs.readdirSync(path.join(ROOT, 'examples')).filter((f) => f.endsWith('.md')).map((f) => path.join(ROOT, 'examples', f)),
  ];
  let checked = 0;
  for (const file of files) {
    // 先剥掉围栏代码块：代码块里是语法示例（如 tutorial.md 的 ./coffee.png），不参与渲染
    const md = fs.readFileSync(file, 'utf-8').replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
    const re = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)/g;
    let m;
    while ((m = re.exec(md))) {
      const src = m[1].replace(/^<|>$/g, '');
      if (/^https?:|^data:/.test(src)) continue;
      // 模拟 Studio 载入模板/示例：没有关联源文件目录，只允许工作根 + 内置只读根
      const hit = resolveImageFile(src, { extraBases: [tmpRoot] });
      assert.ok(fs.existsSync(hit), `${path.basename(file)} 的 ${src} 应能解析到真实文件`);
      checked++;
    }
  }
  assert.ok(checked >= 3, `至少应检查到模板/示例的图片引用，实际 ${checked}`);
});

test('Studio 空白工作根下预览「图文手账」模板成功（旧版 500 越界）', async () => {
  await withStudio(async (base) => {
    const md = fs.readFileSync(path.join(ROOT, 'templates', 'photo-notes.md'), 'utf-8');
    const r = await post(base, '/api/preview', { markdown: md, state: { theme: 'magazine', platform: 'xhs' } });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    const html = Buffer.from(r.body.html[0], 'base64').toString('utf-8');
    assert.match(html, /data:image\/svg\+xml;base64,/);
  });
});

test('Studio 空白工作根下预览含图示例成功', async () => {
  await withStudio(async (base) => {
    for (const name of ['all.md', 'image-demo.md']) {
      const md = fs.readFileSync(path.join(ROOT, 'examples', name), 'utf-8');
      const r = await post(base, '/api/preview', { markdown: md, state: { theme: 'editorial', platform: 'xhs' } });
      assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body).slice(0, 300)}`);
    }
  });
});

test('插入菜单的图片块（内置占位图）立即可预览，不再是坏路径', async () => {
  const snip = MD_BLOCK_SNIPPETS.find((s) => s.id === 'img');
  assert.ok(snip);
  assert.match(snip.text, /\.\/assets\/placeholder-image\.svg/);
  const { ir } = compileToPlan(snip.text, loadTheme('editorial'));
  const img = ir.blocks.find((b) => b.type === 'image');
  assert.ok(img && img.image.uri.startsWith('data:image/svg+xml;base64,'));
  assert.equal(img.image.width, 1200);
});

test('/api/asset 只读预览：内置图 200、工作根内 200、越界 403、不存在 404', async () => {
  await withStudio(async (base) => {
    const ok1 = await fetch(base + '/api/asset?path=' + encodeURIComponent('./assets/notebook.svg'));
    assert.equal(ok1.status, 200);
    assert.equal(ok1.headers.get('content-type'), 'image/svg+xml');
    assert.match(ok1.headers.get('content-security-policy') || '', /default-src 'none'/);

    const up = path.join(tmpRoot, '.studio', 'uploads');
    fs.mkdirSync(up, { recursive: true });
    fs.writeFileSync(path.join(up, 'mine.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    const ok2 = await fetch(base + '/api/asset?path=' + encodeURIComponent('.studio/uploads/mine.svg'));
    assert.equal(ok2.status, 200);

    const out1 = await fetch(base + '/api/asset?path=' + encodeURIComponent('/etc/passwd'));
    assert.equal(out1.status, 403);
    const out2 = await fetch(base + '/api/asset?path=' + encodeURIComponent('../../etc/passwd'));
    assert.equal(out2.status, 403);
    const missing = await fetch(base + '/api/asset?path=' + encodeURIComponent('./assets/nope.png'));
    assert.equal(missing.status, 404);
  });
});

test('用户工作根同名资源优先于内置资源', async () => {
  const localAssets = path.join(tmpRoot, 'assets');
  fs.mkdirSync(localAssets, { recursive: true });
  const mine = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>';
  fs.writeFileSync(path.join(localAssets, 'notebook.svg'), mine);
  await withStudio(async (base) => {
    const r = await fetch(base + '/api/asset?path=' + encodeURIComponent('./assets/notebook.svg'));
    assert.equal(r.status, 200);
    assert.equal(await r.text(), mine);
  });
  fs.rmSync(localAssets, { recursive: true, force: true });
});

test('图片块表单可改写图片路径（旧版只读），装裱参数与题注一起保留', () => {
  const md = '![旧题注](./assets/placeholder-image.svg){frame=sticky,tone=yellow,rotate=-3}';
  const b = parseMarkdown(md).blocks[0];
  const f = formOf(b, md);
  assert.equal(f.src, './assets/placeholder-image.svg');
  const next = validateForm({ ...f, alt: '新题注', src: '.studio/uploads/新图.png' }, 'image');
  const out = applyForm(md, b, next).markdown;
  assert.equal(out, '![新题注](.studio/uploads/新图.png){frame=sticky,tone=yellow,rotate=-3}');
  assert.throws(() => validateForm({ ...f, src: '' }, 'image'), /图片路径为空/);
  assert.match(renderFormSource({ ...next, src: 'a b.png' }).join('\n'), /<a b\.png>/);
});

test('越界判定不再把不存在的候选说成「越界」，找不到时给「找不到图片」', () => {
  assert.throws(() => resolveImageFile('./assets/nope.png', { extraBases: [tmpRoot] }), /找不到图片/);
  assert.throws(() => resolveImageFile('/etc/passwd', { extraBases: [tmpRoot] }), /路径越界/);
});

test('打包后 asar 清单校验脚本可用（源目录模式）', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-pack.mjs'), '--source'], { cwd: ROOT, encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /静态资源/);
});
