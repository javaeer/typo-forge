// v2.5.0 C4 Studio/工程/CI：S6 剩余、S7 CSP、E1–E2、E4–E12、C18–C20
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createStudioServer, setStudioRoot } from '../dist/studio.js';
import { ExportQueue } from '../dist/studio/export-queue.js';
import { probeImage } from '../dist/assets.js';
import { parseChart } from '../dist/chart/parse.js';
import { classifyExportError } from '../dist/export-stage.js';
import { resolveCanvas } from '../dist/design/override.js';
import { normalizeState } from '../dist/studio-options.js';
import { parseMarkdown } from '../dist/parser.js';
import { retypeBlock } from '../dist/blocks-edit.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { buildHTML, buildPDFHTML, normalizePdfDates } from '../dist/renderer.js';

const ROOT = process.cwd();
const ORIG_ROOT = process.cwd();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function withServer(fn) {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`); }
  finally { server.close(); }
}

async function withTempRoot(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-v250-studio-'));
  setStudioRoot(dir);
  try { await fn(dir); }
  finally {
    setStudioRoot(ORIG_ROOT);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runExport(base, markdown, state) {
  const start = await (await fetch(base + '/api/export', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ markdown, state }),
  })).json();
  assert.ok(start.id, '立即返回任务 id');
  for (let i = 0; i < 80; i++) {
    const d = await (await fetch(base + '/api/export/status?id=' + encodeURIComponent(start.id))).json();
    if (d.status !== 'running' && d.status !== 'queued') return d;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('导出任务超时');
}

test('S6/S7 页面响应带 CSP（nonce 绑定内联脚本）+ nosniff，脚本可解析', async () => {
  await withServer(async (base) => {
    const res = await fetch(base + '/');
    const csp = res.headers.get('content-security-policy') || '';
    const html = await res.text();
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(csp.includes("default-src 'self'"), `缺少 default-src：${csp}`);
    assert.ok(csp.includes("object-src 'none'"), '必须禁 object-src');
    assert.ok(csp.includes("base-uri 'none'"), '必须禁 base-uri');
    const nonceM = /script-src 'nonce-([^']+)'/.exec(csp);
    assert.ok(nonceM, `CSP 缺少 script-src nonce：${csp}`);
    const tag = html.match(/<script([^>]*)>/);
    assert.ok(tag, '页面应有脚本');
    assert.ok(tag[1].includes(`nonce="${nonceM[1]}"`), '内联脚本必须带同一个 nonce');
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    assert.doesNotThrow(() => new Function(script), '内联脚本语法必须合法');
    assert.ok(script.includes('const esc ='), '统一转义函数仍在');
    // 两次请求 nonce 必须不同（随机，不可预测）
    const csp2 = (await fetch(base + '/')).headers.get('content-security-policy');
    assert.notEqual(csp2, csp, '每次页面响应应换新 nonce');
  });
});

test('E1 themeList 走 assetDirs 定位真实主题文件（ROOT != 安装目录时名称不退化）', async () => {
  await withTempRoot(async () => {
    await withServer(async (base) => {
      const list = await (await fetch(base + '/api/themes')).json();
      const ed = list.find((x) => x.id === 'editorial');
      assert.ok(ed, '应列出 editorial 主题');
      assert.equal(ed.name, loadTheme('editorial').name, `名称不应退化为 key：${ed.name}`);
      assert.notEqual(ed.name, 'editorial');
    });
  });
});

test('E2 ExportQueue：最多 2 个并发，其余 FIFO 排队', async () => {
  const q = new ExportQueue(2);
  const order = [];
  let release = [];
  const task = (n) => q.run(() => new Promise((res) => {
    order.push('start' + n);
    release.push(() => { order.push('end' + n); res(n); });
  }));
  const ps = [task(1), task(2), task(3), task(4)];
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(q.runningCount, 2, '最多 2 个同时跑');
  assert.equal(q.queuedCount, 2, '其余 2 个排队');
  assert.deepEqual(order, ['start1', 'start2']);
  release[0](); // 1 完成 → 3 启动
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(order.slice(2), ['end1', 'start3']);
  release[1]();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(order.slice(4), ['end2', 'start4']);
  release[2]();
  await new Promise((r) => setTimeout(r, 10));
  release[3]();
  const rs = await Promise.all(ps);
  assert.deepEqual(rs, [1, 2, 3, 4]);
  assert.equal(q.runningCount, 0);
  assert.equal(q.queuedCount, 0);
});

test('E2 导出目录唯一：studio-<stamp>-<id6>，并发两次不互相覆盖', async () => {
  await withTempRoot(async (dir) => {
    await withServer(async (base) => {
      const st = { theme: 'editorial', platform: 'md' };
      const [a, b] = await Promise.all([
        runExport(base, '# 甲\n\n正文\n', st),
        runExport(base, '# 乙\n\n正文\n', st),
      ]);
      assert.equal(a.status, 'done');
      assert.equal(b.status, 'done');
      const re = /^output[\\/]studio-\d{14}-[0-9a-f]{6}$/;
      assert.match(a.result.outDir, re, `目录名格式不符：${a.result.outDir}`);
      assert.match(b.result.outDir, re, `目录名格式不符：${b.result.outDir}`);
      assert.notEqual(a.result.outDir, b.result.outDir, '同秒两次导出不得写同一目录');
      assert.ok(fs.existsSync(path.join(dir, a.result.outDir)));
      assert.ok(fs.existsSync(path.join(dir, b.result.outDir)));
      assert.ok(a.result.outputs[0].url.includes('d=' + encodeURIComponent(path.basename(a.result.outDir))));
    });
  });
});

test('E4 sourceOf 无关联源文件时相对路径按工作根解析（ROOT != cwd 也能找到图片）', async () => {
  await withTempRoot(async (dir) => {
    fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'notes', 'pic.png'), PNG);
    await withServer(async (base) => {
      const r = await fetch(base + '/api/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          markdown: '![图](./pic.png)\n\n正文一段\n',
          state: { theme: 'editorial', platform: 'xhs', file: 'notes/a.md' },
        }),
      });
      const d = await r.json();
      assert.equal(r.status, 200, d.error || '预览应成功');
      const page = Buffer.from(d.html[0], 'base64').toString('utf8');
      assert.ok(page.includes('data:image/png;base64,'), '相对图片应解析到工作根下的 notes/pic.png');
    });
  });
});

test('E5 flushDraft 成功后清除 draftPending（切换文档不重复写旧草稿）', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    assert.ok(script.includes('if (draftPending === rec) draftPending = null;'), '缺少清空待写快照的逻辑');
  });
});

test('E6 probeImage：SVG 扫描 64KB（长注释不误判）；畸形 JPEG 不越界崩溃', () => {
  const pad = '<!-- ' + 'x'.repeat(4000) + ' -->';
  const svg = Buffer.from(`<?xml version="1.0"?>${pad}<svg xmlns="http://www.w3.org/2000/svg" width="12" height="34"></svg>`, 'utf8');
  const p = probeImage(svg, '.svg');
  assert.ok(p, '长注释后的 SVG 仍应识别');
  assert.equal(p.width, 12);
  assert.equal(p.height, 34);
  assert.equal(p.mime, 'image/svg+xml');
  // 截断的 JPEG（段长超出缓冲）不得抛 RangeError
  for (const bad of [
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x01]),
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x00]),
    Buffer.from([0xff, 0xd8, 0xff]),
  ]) {
    assert.doesNotThrow(() => probeImage(bad, '.jpg'));
    assert.equal(probeImage(bad, '.jpg'), null);
  }
});

test('E7 parseJSON 校验数组类型；maxCategories 硬上限 200 不可绕过', () => {
  assert.throws(() => parseChart('{"categories":"甲,乙","series":[{"name":"A"}],"values":[[1,2]]}', 'chart bar'), /categories 必须是数组/);
  assert.throws(() => parseChart('{"categories":["甲"],"series":{"name":"A"},"values":[[1]]}', 'chart bar'), /series 必须是数组/);
  assert.throws(() => parseChart('{"categories":["甲"],"series":[{"name":"A"}],"values":"1"}', 'chart bar'), /values 必须是数组/);
  assert.throws(() => parseChart('{"categories":["甲"],"series":[{"name":"A"}],"values":[1]}', 'chart bar'), /values 第 1 项必须是数组/);
  const cats = Array.from({ length: 201 }, (_, i) => `c${i}`);
  const raw = JSON.stringify({ categories: cats, series: [{ name: 'A' }], values: [cats.map(() => 1)], options: { maxCategories: 9999 } });
  assert.throws(() => parseChart(raw, 'chart bar'), /超过上限 200/);
});

test('E8 MCP 并发 tools/call 串行化：响应流不被日志污染', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-v250-mcp-'));
  try {
    const md = (title) => `# ${title}\n\n` + '正文段落，用来让编译过程有足够工作量。\n\n'.repeat(60);
    const child = spawn(process.execPath, [path.join(ROOT, 'dist/cli.js'), 'mcp'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = [];
    let buf = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error('MCP 超时')); }, 45000);
      child.stdout.on('data', (c) => {
        buf += c.toString('utf8');
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) lines.push(line);
        }
        if (lines.length >= 2) { clearTimeout(timer); resolve(); }
      });
      child.on('error', reject);
    });
    const req = (id, title) => JSON.stringify({
      jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'typoforge_preview', arguments: { markdown: md(title), theme: 'editorial' } },
    }) + '\n';
    child.stdin.write(req(1, '并发甲'));
    child.stdin.write(req(2, '并发乙'));
    await done;
    child.kill();
    // Windows 上子进程退出前目录仍被占用（EBUSY）—— 等它真正退出再清理临时目录
    await new Promise((r) => { if (child.exitCode !== null) r(); else child.once('exit', r); setTimeout(r, 3000); });
    assert.equal(lines.length, 2, `应恰好收到 2 条响应，实际 ${lines.length}：${lines.join(' | ').slice(0, 300)}`);
    const parsed = lines.map((l) => JSON.parse(l));
    assert.deepEqual(parsed.map((p) => p.id).sort(), [1, 2]);
    for (const p of parsed) {
      assert.ok(p.result && p.result.content && p.result.content[0].text, '响应结构完整');
    }
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 静默：Windows 进程句柄释放延迟，临时目录清理失败不影响断言 */ }
  }
});

test('E10 画幅尺寸上下界 160..8000：resolveCanvas 报错、normalizeState 丢弃并留 notes', () => {
  assert.throws(() => resolveCanvas('', '0x0'), /160\.\.8000/);
  assert.throws(() => resolveCanvas('', '9000x1440'), /160\.\.8000/);
  assert.throws(() => resolveCanvas('', '1080x99999'), /160\.\.8000/);
  assert.deepEqual(resolveCanvas('', '800x600'), { width: 800, height: 600, label: '800x600' });
  assert.deepEqual(resolveCanvas('', '160x8000'), { width: 160, height: 8000, label: '160x8000' });
  const s = normalizeState({ theme: 'editorial', platform: 'xhs', size: '0x0' });
  assert.equal(s.size, '');
  assert.ok((s.__tfNotes || []).some((n) => n.includes('画幅尺寸超出范围')), `应留 notes：${JSON.stringify(s.__tfNotes)}`);
  const ok = normalizeState({ theme: 'editorial', platform: 'xhs', size: '1080x1440' });
  assert.equal(ok.size, '1080x1440');
});

test('E11 引用前缀剥离容忍 `>文字`（无空格），空内容提前返回', () => {
  const md = '> >无空格引用\n';
  const ir = parseMarkdown(md, 'x.md');
  const inner = ir.blocks[0].children[0];
  const out = retypeBlock(md, inner, 'paragraph');
  assert.equal(out, '> 无空格引用\n', '内层 `>` 应被剥掉且不把 `>` 带进正文');
  // 空内容行（unq.length === 0）提前返回，不进入后续下标访问
  const src = fs.readFileSync(path.join(ROOT, 'src', 'blocks-edit.ts'), 'utf-8');
  assert.ok(src.includes('if (unq.length === 0) return [];'), '缺少空内容行提前返回');
  assert.match(src, /\^ \{0,3\}>\(\?: \|\\t\)\?/);
});

test('E12 CI electron job 不再残留 macOS 条件步骤（macOS 全部在 macos-suite）', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf-8');
  const e0 = ci.indexOf('  electron:');
  const e1 = ci.indexOf('  macos-suite:');
  assert.ok(e0 > 0 && e1 > e0, '应能定位 electron 与 macos-suite 两个 job');
  const electron = ci.slice(e0, e1);
  assert.equal(/runner\.os\s*==\s*'macOS'/.test(electron), false, 'electron job 不应再有 macOS 条件步骤');
  assert.equal(electron.includes('系统要求核查'), false);
  assert.equal(electron.includes('老系统包核查'), false);
  assert.equal(electron.includes('冒烟启动（macOS）'), false);
  const macos = ci.slice(e1);
  assert.ok(macos.includes('系统要求核查'), 'macos-suite 仍保留系统要求核查');
  assert.ok(macos.includes('老系统包核查'), 'macos-suite 仍保留 legacy 核查');
});

test('C18 dense 拼接覆盖指令块/定义列表/脚注：行内样式按需注入', () => {
  const t = loadTheme('editorial');
  // 定义列表里的链接与删除线：之前 dense 漏拼 defList，样式不会注入
  const md = '术语甲\n: 定义 [链接](https://a.com) ~~删~~\n术语乙\n: 定义二\n';
  const { plan, token } = compileToPlan(md, t);
  assert.equal(plan.pages[0][0].variant, 'deflist');
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.ok(html.includes('.content a'), '定义列表里的链接应触发链接样式');
  assert.ok(html.includes('.content del'), '定义列表里的删除线应触发 del 样式');
  // 指令块 items：steps 条目里的行内标记
  const steps = ':::steps 三步\n1. 第一步 [看这里](https://b.com)\n2. 第二步\n:::\n';
  const p2 = compileToPlan(steps, t);
  const h2 = buildHTML(p2.plan.pages[0], p2.token, 1, p2.plan.pages.length, 1);
  assert.ok(h2.includes('<a href="https://b.com"') || h2.includes('https://b.com'), '步骤条目内容应参与 dense 判定');
});

test('C19 classifyExportError：下载失败先于渲染引擎缺失判定', () => {
  assert.equal(classifyExportError(new Error('浏览器下载失败：ECONNRESET')).code, 'BROWSER_DOWNLOAD_FAILED');
  assert.equal(classifyExportError(new Error('BROWSER_DOWNLOAD_FAILED')).code, 'BROWSER_DOWNLOAD_FAILED');
  assert.equal(classifyExportError(new Error('渲染引擎不可用')).code, 'BROWSER_MISSING');
  assert.equal(classifyExportError(new Error('Chromium 未安装')).code, 'BROWSER_MISSING');
});

test('C20 PDF 单文档组装：一份 CSS 覆盖所有页 + 每页独立容器', () => {
  const t = loadTheme('editorial');
  const md1 = '# 第一页\n\n普通正文。\n\n:::page\n\n# 第二页\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n';
  const { plan, token } = compileToPlan(md1, t);
  assert.ok(plan.pages.length >= 2, '应至少两页');
  const pdfHtml = buildPDFHTML(plan.pages, token);
  assert.equal((pdfHtml.match(/<!DOCTYPE html>/g) || []).length, 1, '只能有一份文档声明');
  assert.equal((pdfHtml.match(/<html/g) || []).length, 1, '只能有一个 html 根');
  assert.equal((pdfHtml.match(/<style>/g) || []).length, 1, '只能有一份 style');
  assert.equal((pdfHtml.match(/<body>/g) || []).length, 1, '只能有一个 body');
  assert.equal((pdfHtml.match(/class="pdf-page"/g) || []).length, plan.pages.length, '每页一个 .pdf-page 容器');
  assert.ok(pdfHtml.includes('.table-slot table'), '第二页的表格样式必须合并进同一份 CSS');
  // 单页 buildHTML 不应包含表格样式（按需注入的守线）
  const firstPageOnly = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  assert.equal(firstPageOnly.includes('.table-slot table'), false, '第一页没有表格，不应注入表格样式');
});

test('C20 PDF 日期归一化只改 CreationDate / ModDate，等长替换不动内容流', () => {
  const src = `%PDF-1.7\n/CreationDate (D:20260601123456+00'00')\n/ModDate (D:20260601123456+00'00')\nstream D:20260601123456 endstream\n/Producer (Skia/PDF m156)`;
  const out = normalizePdfDates(src);
  assert.equal(out.length, src.length, '等长替换，不改变 xref 偏移');
  assert.equal(out.includes("/CreationDate (D:20000101000000+00'00')"), true);
  assert.equal(out.includes("/ModDate (D:20000101000000+00'00')"), true);
  assert.equal(out.includes('stream D:20260601123456 endstream'), true, '内容流里的同形字节不得被改写');
});

test('C20 字体告警状态按渲染调用隔离（不再模块级 once）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'runtime.ts'), 'utf-8');
  assert.equal(/let\s+fontWarned\s*=/.test(src), false, '不得再有模块级 fontWarned');
  assert.match(src, /function checkFontStatus\(status: FontStatus, state: FontWarnState\)/);
  assert.match(src, /const fontWarn: FontWarnState = \{ warned: false \}/);
});
