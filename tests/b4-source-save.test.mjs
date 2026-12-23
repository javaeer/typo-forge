// B4：显式写回源文件（冲突检测 / 备份 / 原子写 / 白名单安全）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStudioServer, isAuthorizedSource, saveSourceFile, SourceConflictError } from '../dist/studio.js';

async function withServer(fn) {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`); }
  finally { server.close(); }
}

test('B4-1 桌面链路：打开真实 MD → 写回 → 备份 → 冲突拒绝 → 强制覆盖仍备份', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-b4-'));
  const real = path.join(dir, '初新·人和牲口.md');
  fs.writeFileSync(real, '# 初新\n\n原文\n', 'utf-8');
  await withServer(async (base) => {
    const up = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('初新·人和牲口.md')
      + '&realpath=' + encodeURIComponent(real), { method: 'POST', body: fs.readFileSync(real) })).json();
    const state = { file: up.path };
    const info = await (await fetch(base + '/api/source/info', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }),
    })).json();
    assert.equal(info.linked, true);
    assert.equal(info.realPath, real);
    assert.equal(info.currentHash, info.openedHash);
    assert.equal(isAuthorizedSource(real), true);

    // 正常写回
    const save = await (await fetch(base + '/api/source/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: '# 初新\n\n改后\n', state, baseHash: info.openedHash }),
    })).json();
    assert.equal(fs.readFileSync(real, 'utf-8'), '# 初新\n\n改后\n');
    assert.ok(save.backup && save.backup.includes('.typoforge-backups'), save.backup);
    const backups = fs.readdirSync(path.join(dir, '.typoforge-backups'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, '.typoforge-backups', backups[0]), 'utf-8'), '# 初新\n\n原文\n');

    // 外部修改 → 冲突 409，拒绝覆盖
    fs.writeFileSync(real, '# 初新\n\n外部版本\n', 'utf-8');
    const conflict = await fetch(base + '/api/source/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: '# 初新\n\n本地覆盖\n', state, baseHash: save.hash }),
    });
    assert.equal(conflict.status, 409);
    const cj = await conflict.json();
    assert.equal(cj.code, 'SOURCE_CONFLICT');
    assert.equal(fs.readFileSync(real, 'utf-8'), '# 初新\n\n外部版本\n', '冲突时绝不覆盖');

    // 二次确认强制覆盖 → 成功，且外部版本被备份
    const forced = await (await fetch(base + '/api/source/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: '# 初新\n\n本地覆盖\n', state, baseHash: save.hash, force: true }),
    })).json();
    assert.equal(fs.readFileSync(real, 'utf-8'), '# 初新\n\n本地覆盖\n');
    assert.equal(fs.readdirSync(path.join(dir, '.typoforge-backups')).length, 2);
    assert.equal(forced.hash.length, 64);

    // 浏览器模式（无 realpath）：明确拒绝写回
    const browser = await fetch(base + '/api/source/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: 'x', state: { file: '' }, baseHash: '' }),
    });
    assert.equal(browser.status, 400);
    try { fs.unlinkSync(up.path); } catch {}
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('B4-2 安全边界：任意路径/穿越/未授权路径不可写', () => {
  assert.equal(isAuthorizedSource('/etc/passwd'), false);
  assert.equal(isAuthorizedSource('/workspace/typo-forge/../../etc/passwd'), false);
  assert.equal(isAuthorizedSource(''), false);
  assert.throws(() => saveSourceFile('/etc/passwd', 'evil', ''), /未授权/);
  assert.ok(SourceConflictError.prototype instanceof Error);
});

test('B4-3 页面与 Electron 桥具备受控写回锚点', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    assert.doesNotThrow(() => new Function(script));
    for (const a of ['btnSaveSource', 'saveSource', 'refreshSourceInfo', '/api/source/save', '/api/source/info', 'S.sourceFile']) {
      assert.ok(script.includes(a), `页面缺少 ${a}`);
    }
  });
  const preload = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf-8');
  const main = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.js'), 'utf-8');
  assert.ok(preload.includes('saveFile') && preload.includes('ipcRenderer.invoke'));
  assert.ok(main.includes("ipcMain.handle('tf:save-file'") && main.includes('isAuthorizedSource'));
});
