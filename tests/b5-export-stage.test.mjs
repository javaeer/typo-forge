// B5：导出阶段与错误码（轮询 + 结构化诊断）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classifyExportError } from '../dist/export-stage.js';
import { createStudioServer } from '../dist/studio.js';

async function withServer(fn) {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`); }
  finally { server.close(); }
}

async function runExport(base, markdown, state) {
  const start = await (await fetch(base + '/api/export', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ markdown, state }),
  })).json();
  assert.ok(start.id, '立即返回任务 id');
  for (let i = 0; i < 60; i++) {
    const d = await (await fetch(base + '/api/export/status?id=' + encodeURIComponent(start.id))).json();
    if (d.status !== 'running') return d;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('导出任务超时');
}

test('B5-1 错误码分类：稳定编码 + 用户语言解释 + 建议', () => {
  assert.equal(classifyExportError(new Error('找不到图片：./missing.png')).code, 'ASSET_NOT_FOUND');
  assert.equal(classifyExportError(new Error('找不到主题：foo')).code, 'ASSET_NOT_FOUND');
  assert.equal(classifyExportError(new Error('渲染引擎不可用')).code, 'BROWSER_MISSING');
  assert.equal(classifyExportError(new Error('EACCES: permission denied')).code, 'OUTPUT_NOT_WRITABLE');
  assert.equal(classifyExportError(new Error('指令块未闭合：:::stat')).code, 'INVALID_MARKDOWN');
  const ov = new Error('超高块无法分页');
  ov.code = 'LAYOUT_OVERFLOW';
  ov.detail = { line: 3 };
  const r = classifyExportError(ov);
  assert.equal(r.code, 'LAYOUT_OVERFLOW');
  assert.equal(r.pathOrLine, '第 4 行');
  assert.ok(r.suggestion.length > 0);
});

test('B5-2 轮询导出成功：阶段完整、结果可下载、等待秒数可用', async () => {
  await withServer(async (base) => {
    const d = await runExport(base, '# 导出测试\n\n正文一段。\n', { theme: 'editorial', platform: 'md' });
    assert.equal(d.status, 'done');
    assert.equal(typeof d.waitedSec, 'number');
    const stages = d.stages.map((s) => s.stage);
    for (const s of ['检查环境', '编译', '分页', '生成产物', '打包', '完成']) assert.ok(stages.includes(s), `缺少阶段 ${s}`);
    assert.ok(d.result.outputs.length >= 1);
    assert.ok(d.result.zipUrl.includes('/api/zip'));
  });
});

test('B5-3 轮询导出失败：ASSET_NOT_FOUND / LAYOUT_OVERFLOW + 可复制诊断', async () => {
  await withServer(async (base) => {
    const missing = await runExport(base, '# T\n\n![x](./missing-b5.png)\n', { theme: 'editorial', platform: 'md' });
    assert.equal(missing.status, 'error');
    assert.equal(missing.error.code, 'ASSET_NOT_FOUND');
    assert.ok(missing.diagnostic.includes('ASSET_NOT_FOUND') && missing.diagnostic.includes('建议：'));
    assert.ok(missing.waitedSec >= 0);

    const overflow = await runExport(base, '# ' + '长标题'.repeat(300) + '\n', { theme: 'editorial', platform: 'md' });
    assert.equal(overflow.status, 'error');
    assert.equal(overflow.error.code, 'LAYOUT_OVERFLOW');
    assert.ok(overflow.diagnostic.includes('LAYOUT_OVERFLOW'));
  });
});

test('B5-4 页面具备轮询阶段进度与错误诊断面板', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    assert.doesNotThrow(() => new Function(script));
    for (const a of ['pollExport', '/api/export/status', 'btnExportRetry', 'btnCopyDiag', 'export-progress']) {
      assert.ok((script + html).includes(a), `缺少 ${a}`);
    }
  });
});
