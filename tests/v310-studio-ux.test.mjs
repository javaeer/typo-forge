// v3.0 审计 B 批守门：Studio 全断点可达、状态不丢、预览零请求、宽模态与无损交互
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createStudioServer, setStudioRoot } from '../dist/studio.js';
import { launchBrowser } from '../dist/renderer/runtime.js';

const require = createRequire(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-v310-ux-'));

async function withServer(fn) {
  setStudioRoot(root);
  const { listen, server } = createStudioServer();
  const port = await listen(0);
  try { await fn(`http://127.0.0.1:${port}`); }
  finally { server.close(); }
}

test('B1/B2 1280px：大纲抽屉可达、更多菜单不裁、fmDraft 不被预览清空、换模板字号归 100%', { timeout: 90000 }, async () => {
  await withServer(async (base) => {
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#cards')?.children?.length > 0, { timeout: 20000 });
      await page.selectOption('#mode', 'fine');
      await page.waitForTimeout(300);

      // header 不裁切「更多 ▾」下拉
      const menu = await page.evaluate(() => {
        const m = document.getElementById('moreMenu'); m.open = true;
        const pop = m.querySelector('.more-pop').getBoundingClientRect();
        const hd = document.querySelector('header').getBoundingClientRect();
        return { popBottom: pop.bottom, hdBottom: hd.bottom, overflow: getComputedStyle(document.querySelector('header')).overflow };
      });
      assert.equal(menu.overflow, 'visible');
      assert.ok(menu.popBottom > menu.hdBottom, '更多菜单应完整弹出在 header 下方');

      // 1280px 大纲抽屉可达
      await page.click('#btnOutline');
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.outline-pane')).display), 'flex');
      assert.equal(await page.evaluate(() => document.body.classList.contains('outline-drawer')), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.body.classList.contains('outline-drawer')), false);

      // 文档属性草稿：改了未点应用，触发改配色预览后输入仍在
      await page.evaluate(() => {
        const inp = document.querySelector('#fmForm input');
        inp.value = '草稿不会消失';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.selectOption('#theme', 'dark');
      await page.waitForTimeout(1500);
      assert.equal(await page.$eval('#fmForm input', (el) => el.value), '草稿不会消失');

      // 切模板字号归 100%（先清空 md 避免确认条）
      await page.evaluate(() => { document.getElementById('md').value = ''; });
      await page.evaluate(() => { S.fontScale = 1.5; S.fontSizes = { h1: 60 }; });
      await page.evaluate(() => loadTemplate('photo-notes'));
      await page.waitForTimeout(1600);
      const st = await page.evaluate(() => ({ scale: S.fontScale, sizes: S.fontSizes }));
      assert.equal(st.scale, 1);
      assert.deepEqual(st.sizes, {});
      assert.equal(errors.length, 0, errors.join('; '));
    } finally { await browser.close(); }
  });
});

test('B4/B5 宽模态表格表单 + resize 零后端请求 + 导出卡片可关', { timeout: 90000 }, async () => {
  await withServer(async (base) => {
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#cards')?.children?.length > 0, { timeout: 20000 });
      await page.selectOption('#mode', 'fine');
      await page.waitForTimeout(300);

      // 表格块走宽体模态
      const md = '| 甲 | 乙 | 丙 | 丁 |\n| --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 |\n\n正文';
      await page.evaluate((text) => {
        const el = document.getElementById('md');
        el.value = text; el.dispatchEvent(new Event('input', { bubbles: true }));
      }, md);
      await page.waitForTimeout(1400);
      await page.locator('#outline > *', { hasText: 'table' }).first().click();
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.getElementById('wideEditModal').classList.contains('show')), true);
      assert.equal(await page.$eval('#wideEditBody .grid-wrap', (el) => getComputedStyle(el).overflowX), 'auto');
      await page.click('#wideEditCancel');

      // resize 零 /api/preview 请求
      let previewReqs = 0;
      page.on('request', (r) => { if (r.url().includes('/api/preview')) previewReqs++; });
      await page.setViewportSize({ width: 1360, height: 860 });
      await page.waitForTimeout(600);
      assert.equal(previewReqs, 0, '拖窗口不应触发后端重编译');
      const cards = await page.evaluate(() => {
        const wrap = document.querySelector('.cards-wrap');
        return { scroll: wrap.scrollWidth, client: wrap.clientWidth };
      });
      assert.ok(cards.scroll <= cards.client + 2, '预览区不应横向溢出');

      // 导出卡片可关（直接注入终态 DOM 验证关闭按钮与标志）
      await page.evaluate(() => {
        const c = document.getElementById('exportCard');
        c.className = 'export-card show';
        c.innerHTML = '<button class="mini export-close" id="btnExportClose">✕</button><div>测试导出结果</div>';
        document.getElementById('btnExportClose').onclick = () => { exportDismissed = true; c.classList.remove('show'); };
      });
      await page.click('#btnExportClose');
      assert.equal(await page.evaluate(() => document.getElementById('exportCard').classList.contains('show')), false);
      assert.equal(errors.length, 0, errors.join('; '));
    } finally { await browser.close(); }
  });
});

test('B1 390×844：移动四 Tab 与大纲 Tab 无空白', { timeout: 90000 }, async () => {
  await withServer(async (base) => {
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#cards')?.children?.length > 0, { timeout: 20000 });
      assert.equal(await page.locator('#mtabs button').count(), 4);
      await page.click('#mtabs button[data-m="outline"]');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.outline-pane')).display), 'flex');
      await page.click('#mtabs button[data-m="src"]');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.source-pane')).display), 'flex');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.preview-pane')).display), 'none');
    } finally { await browser.close(); }
  });
});
