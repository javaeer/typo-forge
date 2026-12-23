// B3：自动草稿 + 统一撤销重做 + 原子打开 + 上传 contentHash
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStudioServer } from '../dist/studio.js';
import { launchBrowser } from '../dist/renderer/runtime.js';

async function withServer(fn) {
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`); }
  finally { server.close(); }
}

test('B3-1 Studio 页面内嵌脚本语法有效且具备草稿/撤销重做/原子打开锚点', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    const m = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(m, '存在内嵌脚本');
    assert.doesNotThrow(() => new Function(m[1]), '内嵌 JS 语法必须合法');
    for (const anchor of [
      'draftDB', 'draftRead', 'draftWrite', 'scheduleDraft', 'flushDraft', 'checkDraft',
      'commitMarkdown', 'const REDO = []', 'btnRedo', 'flushTypingUndo',
      'async function openMd', 'window.confirm', 'saveSource',
    ]) {
      assert.ok(m[1].includes(anchor), `缺少锚点 ${anchor}`);
    }
    assert.ok(html.includes('id="draftBar"'), '草稿恢复条存在');
  });
});

test('B3-2 /api/upload 返回稳定 contentHash（草稿与写回冲突检测共用）', async () => {
  await withServer(async (base) => {
    const body = '# 草稿\n\n正文';
    const up = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('草稿.md'), { method: 'POST', body })).json();
    assert.equal(up.contentHash.length, 64);
    const up2 = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('草稿.md'), { method: 'POST', body })).json();
    assert.equal(up2.contentHash, up.contentHash, '同内容哈希一致');
    const up3 = await (await fetch(base + '/api/upload?name=' + encodeURIComponent('草稿.md'), { method: 'POST', body: body + '改' })).json();
    assert.notEqual(up3.contentHash, up.contentHash, '不同内容哈希不同');
    assert.equal(up3.savedName, '草稿-2.md', '不同内容不覆盖');
    for (const p of [up.path, up2.path, up3.path]) { try { fs.unlinkSync(p); } catch {} }
  });
});

test('B3-3 真实浏览器：草稿输入可恢复、放弃不再询问、撤销与重做可用', { timeout: 60000 }, async () => {
  await withServer(async (base) => {
    const browser = await launchBrowser();
    const page = await browser.newPage();
    try {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForSelector('#md');
      await page.waitForFunction(() => document.querySelector('#cards')?.children?.length > 0, { timeout: 20000 });
      const token = '草稿唯一标记B3_' + Date.now();
      const fill = async (text) => {
        await page.evaluate(() => document.getElementById('md').blur());
        await page.fill('#md', text);
      };
      // 输入唯一文本 → 等草稿防抖 → 重载 → 恢复
      await fill('# 草稿测试\n\n' + token);
      await page.waitForTimeout(1200);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#draftBar.show', { timeout: 10000 });
      await page.click('#btnDraftRestore');
      await page.waitForTimeout(300);
      assert.ok((await page.$eval('#md', (el) => el.value)).includes(token), '草稿正文恢复');
      // 放弃草稿 → 重载不再询问
      await fill('# 草稿测试\n\n' + token + '第二版');
      await page.waitForTimeout(1200);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#draftBar.show', { timeout: 10000 });
      await page.click('#btnDraftDismiss');
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(600);
      assert.equal(await page.$eval('#draftBar', (el) => el.classList.contains('show')), false, '放弃后不再询问');
      // 撤销/重做：两次独立输入会话
      await fill('# 撤销测试\n\n原文');
      await page.waitForTimeout(1000);
      await fill('# 撤销测试\n\n改写后的文字');
      await page.waitForTimeout(1000);
      await page.evaluate(() => document.getElementById('md').blur());
      await page.waitForTimeout(200);
      await page.click('#btnUndo');
      await page.waitForTimeout(300);
      const afterUndo = await page.$eval('#md', (el) => el.value);
      assert.ok(afterUndo.includes('原文') && !afterUndo.includes('改写后的文字'), '撤销回到改写前：' + afterUndo);
      await page.click('#btnRedo');
      await page.waitForTimeout(300);
      assert.ok((await page.$eval('#md', (el) => el.value)).includes('改写后的文字'), '重做回到改写后');
    } finally {
      await browser.close();
    }
  });
});
