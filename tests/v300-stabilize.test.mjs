// v3.0.0 最新提交排查回归：图表单行图例逐字节稳定 / 非环回监听写保护 / SVG 百分比回退 / 工程脚本还原
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseChart } from '../dist/chart/parse.js';
import { chartToSVG, chartHeight } from '../dist/chart/render.js';
import { loadTheme } from '../dist/compiler.js';
import { probeImage } from '../dist/assets.js';
import { createStudioServer } from '../dist/studio.js';

test('S1 chartHeight：单行图例沿用旧公式（fs * 2.6 不取整），多行才按行数预留', () => {
  const token = loadTheme('editorial');
  const spec = parseChart('title=季度活跃用户 unit=万\n季度,活跃用户,新增用户\nQ1,120,34\nQ2,158,51\n', 'chart bar');
  const h = chartHeight(spec, token, 900);
  assert.equal(h, 534, `单行图例图表高度应与 v3.0.0 基线一致（534），实际 ${h}`);
  const svg = chartToSVG(spec, token, 900, h);
  assert.ok(svg.includes('width="900" height="534"'), 'SVG 高度应与估算同源');
});

test('S2 Studio 非环回监听：无令牌的写请求被拒，带令牌与只读 GET 仍可用', async () => {
  const { server, listen } = createStudioServer();
  const port = await listen(0, '0.0.0.0');
  try {
    const base = `http://127.0.0.1:${port}`;
    const body = JSON.stringify({ markdown: '# 标题\n' });

    // 无 Origin、无令牌的直连 POST：非环回监听下必须 403（防同网段进程改文件）
    const noTok = await fetch(base + '/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(noTok.status, 403, `非环回监听下无令牌写请求应 403，实际 ${noTok.status}`);

    // 页面加载与只读接口不受影响（img src 等无法附带自定义头）
    const pageRes = await fetch(base + '/');
    assert.equal(pageRes.status, 200);
    const pageTxt = await pageRes.text();
    const tokMatch = pageTxt.match(/const __TF_TOKEN = '([^']+)'/);
    assert.ok(tokMatch, '页面应注入会话令牌');
    const cfgRes = await fetch(base + '/api/config');
    assert.equal(cfgRes.status, 200, '只读 /api/config 无需令牌');

    // 带页面令牌的写请求正常通过
    const withTok = await fetch(base + '/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TF-Token': tokMatch[1] },
      body,
    });
    assert.equal(withTok.status, 200, `带令牌的预览请求应 200，实际 ${withTok.status}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('S3 assets：SVG 百分比宽高回退 viewBox（不被 "100%" 误算成 0 尺寸）', () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 480 360"></svg>');
  const p = probeImage(svg, '.svg');
  assert.deepEqual([p.width, p.height, p.mime], [480, 360, 'image/svg+xml']);
});

test('S4 工程配置：调试残留已清理（dev 仍为 watch、构建脚本走 pnpm、CLI 不读通用 HOST）', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.match(pkg.scripts.dev, /--watch/, 'dev 应保持 tsc --watch');
  assert.ok(!pkg.scripts.dev.includes('0.0.0.0'), 'dev 不应默认监听 0.0.0.0');
  assert.equal(pkg.scripts.start, undefined, '不保留调试用的 start 脚本');
  assert.match(pkg.scripts['electron:dev'], /pnpm build/);
  assert.match(pkg.scripts.dist, /pnpm build/);

  const cliSrc = fs.readFileSync('src/cli.ts', 'utf8');
  assert.ok(cliSrc.includes('process.env.TYPEFORGE_HOST'), 'CLI 应读 TYPEFORGE_HOST');
  assert.ok(!/process\.env\.HOST\b/.test(cliSrc), 'CLI 不应读通用 HOST（zsh 内置主机名变量会误设监听地址）');
});
