// v2.4.1：Studio 可信度与响应式收敛（P1 状态/文案 + P2 布局）
// 不变量：预览返回绑定与生效值；文案如实；模板切换不泄漏覆盖；
// 1080 宽顶栏不溢出/不换行；简洁模式模板区折叠；窄屏三 Tab 可切回源码。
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

test('v241-1 预览返回 bindings/chrome，页面文案与控件结构已按 P1 修正', async () => {
  await withServer(async (base) => {
    const md = fs.readFileSync('examples/series-chapter.md', 'utf8');
    const d = await (await fetch(base + '/api/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: md, state: { theme: 'editorial', platform: 'xhs' } }),
    })).json();
    assert.equal(d.bindings.brand, 'series/chapter/season');
    assert.equal(d.bindings.coverKicker, 'badge');
    assert.equal(d.bindings.prev, 'prev');
    assert.equal(d.bindings.next, 'next');
    assert.equal(d.chrome.brand, '会宁人的年 · 第七章 · 正月初一上午');
    assert.equal(d.chrome.coverKicker, '会宁人的年 · 第七章');
    assert.equal(d.chrome.prev, '第六章 · 禁忌');

    const html = await (await fetch(base + '/')).text();
    assert.ok(html.includes('八项各自独立'), '文案应为八项');
    assert.equal(html.includes('九项各自独立'), false, '不应再出现九项');
    assert.ok(html.includes('{date} 需在 frontmatter 提供 date'), 'date 口径如实');
    assert.equal((html.match(/class="field chrome"/g) || []).length, 8, '八行都带生效值容器');
    assert.equal((html.match(/class="resolved"/g) || []).length, 8, '每行都有 resolved 展示位');
    assert.ok(html.includes('id="mtabs"'), '窄屏三 Tab 存在');
    assert.ok(html.includes('id="moreMenu"'), '链接/支持收入更多菜单');
    const m = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(m);
    assert.doesNotThrow(() => new Function(m[1]), '内嵌脚本语法合法');
    for (const anchor of [
      'lastBindings = d.bindings || {}', 'lastChrome = d.chrome || {}',
      'updateChromeResolved', '文档绑定 ', 'S.badge = undefined; S.prev = undefined; S.next = undefined;',
      "confirmDialog('载入模板', '载入模板会替换当前正文", 'btnFmJump', 'scrollPastFrontmatter', 'm-view-src',
    ]) assert.ok(m[1].includes(anchor), `缺少锚点 ${anchor}`);
  });
});

test('v241-2 真实浏览器 1080 宽：顶栏不溢出、生效值可见、模板区折叠、模板切换需确认', { timeout: 60000 }, async () => {
  await withServer(async (base) => {
    const md = fs.readFileSync('examples/series-chapter.md', 'utf8');
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1080, height: 800 } });
    try {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.waitForSelector('#md');
      await page.waitForFunction(() => document.querySelector('#cards')?.children?.length > 0, { timeout: 20000 });
      await page.evaluate((text) => {
        const el = document.getElementById('md');
        el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, md);
      await page.waitForFunction(() => document.getElementById('headerVal')?.textContent?.includes('文档：'), { timeout: 15000 });
      const r = await page.evaluate(() => {
        const h = document.querySelector('header');
        const controls = [...document.querySelectorAll('header button, header select, details.more>summary')];
        return {
          headerScroll: h.scrollWidth, headerClient: h.clientWidth,
          wrapped: controls.filter((e) => e.offsetHeight > 40).length,
          tplOpen: document.getElementById('secTpl').open,
          bd: document.getElementById('bdChrome').textContent,
          headerVal: document.getElementById('headerVal').textContent,
          kickerVal: document.getElementById('kickerVal').textContent,
          badgeVal: document.getElementById('badgeVal').textContent,
          toolsOverflow: document.querySelector('.src-tools').scrollWidth > document.querySelector('.src-tools').clientWidth + 1,
          mtabs: getComputedStyle(document.querySelector('.mtabs')).display,
        };
      });
      assert.ok(r.headerScroll <= r.headerClient + 1, `顶栏溢出 ${r.headerScroll}>${r.headerClient}`);
      assert.equal(r.wrapped, 0, '顶栏按钮/下拉不得换行或被压成竖排');
      assert.equal(r.tplOpen, false, '简洁模式正文非空时模板区折叠');
      assert.equal(r.bd, '文档绑定 4 项', '摘要应显示文档绑定数量');
      assert.ok(r.headerVal.startsWith('文档：会宁人的年'), '页眉生效值来自 frontmatter');
      assert.ok(r.kickerVal.startsWith('文档：'));
      assert.equal(r.badgeVal, '未设置', '徽标槽位不谎称跟随 frontmatter');
      assert.equal(r.toolsOverflow, false, '左栏工具条不横向溢出');
      assert.equal(r.mtabs, 'none', '桌面宽度不显示窄屏 Tab');

      // 模板切换：正文非空必须先确认；取消后正文不变
      await page.evaluate(() => { document.getElementById('secTpl').open = true; });
      const before = await page.$eval('#md', (el) => el.value);
      await page.click('.tpl-card');
      await page.waitForSelector('#confirmModal.show', { timeout: 3000 });
      await page.click('#confirmCancel');
      await page.waitForTimeout(250);
      assert.equal(await page.$eval('#confirmModal', (el) => el.classList.contains('show')), false, '模板替换需先确认');
      assert.equal(await page.$eval('#md', (el) => el.value), before, '取消后正文保持不变');

      // 窄屏：三 Tab 切换可回到源码与参数
      await page.setViewportSize({ width: 900, height: 760 });
      await page.waitForTimeout(200);
      const n = await page.evaluate(() => {
        const disp = (sel) => getComputedStyle(document.querySelector(sel)).display;
        const tabs = getComputedStyle(document.querySelector('.mtabs')).display;
        document.querySelector('#mtabs button[data-m="src"]').click();
        const src = disp('.source-pane');
        document.querySelector('#mtabs button[data-m="panel"]').click();
        const panel = disp('.panel');
        return { tabs, src, panel };
      });
      assert.equal(n.tabs, 'flex', '窄屏显示三 Tab');
      assert.equal(n.src, 'flex', '可切回源码栏');
      assert.equal(n.panel, 'flex', '可切回参数台');
    } finally {
      await browser.close();
    }
  });
});
