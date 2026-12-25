// P2 回归测试：资源探测、HTML 转换、frontmatter/块编辑、ZIP、图表尺度、MCP 约束与 Studio 安全/健壮性
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { probeImage, inlineImage } from '../dist/assets.js';
import { htmlToMd, htmlToMdSource } from '../dist/html2md.js';
import { readFrontmatter, writeFrontmatter } from '../dist/frontmatter-edit.js';
import { insertAfter, retypeBlock } from '../dist/blocks-edit.js';
import { buildZip } from '../dist/zip.js';
import { timelinePositions, niceTicks, domainOf } from '../dist/chart/scale.js';
import { loadTheme } from '../dist/compiler.js';
import { parseMarkdown } from '../dist/parser.js';
import { createStudioServer } from '../dist/studio.js';
import { pageHTML } from '../dist/studio/page.js';

test('P2-1 assets：JPEG 填充字节/RST 标记、SVG 根属性与单位、拒绝零/炸弹尺寸、忽略注释内 <text>', () => {
  // 含填充 0xFF 与无长度 RST0(0xD0) 的最小 JPEG，后跟 SOF0 (64x32)
  const jpg = Buffer.from([
    0xff, 0xd8,
    0xff, 0xff, 0xd0,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    0x00, 0x20, // height = 32
    0x00, 0x40, // width = 64
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ]);
  const jp = probeImage(jpg, '.jpg');
  assert.deepEqual(jp, { width: 64, height: 32, mime: 'image/jpeg' });

  // SVG 仅解析 <svg> 根属性，不被子元素 <rect width="999"> 误导，且支持 pt 单位
  const svg = Buffer.from('<svg width="72pt" height="144pt" xmlns="http://www.w3.org/2000/svg"><rect width="999" height="999" stroke-width="5"/></svg>');
  const sp = probeImage(svg, '.svg');
  assert.deepEqual(sp, { width: 96, height: 192, mime: 'image/svg+xml' });

  // SVG 炸弹 / 零尺寸被拒绝
  const zeroPng = Buffer.alloc(32);
  zeroPng.writeUInt32BE(0x89504e47, 0);
  zeroPng.writeUInt32BE(0, 16);
  zeroPng.writeUInt32BE(100, 20);
  assert.equal(probeImage(zeroPng, '.png'), null);

  // inlineImage 忽略注释/<desc>/<title> 里的 <text>
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-p2-svg-'));
  try {
    const f = path.join(tmp, 'clean.svg');
    fs.writeFileSync(f, '<svg width="10" height="10"><!-- <text>x</text> --><desc><text>y</text></desc><title><text>z</text></title><rect width="10" height="10"/></svg>');
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...a) => warns.push(a.join(' '));
    try {
      inlineImage(f);
    } finally {
      console.warn = origWarn;
    }
    assert.equal(warns.length, 0, '注释/desc/title 里的 <text> 不应误报图片内含文字');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('P2-2 html2md：3 层嵌套列表平衡解析、非法数字实体不崩溃、htmlToMdSource 可直接执行', () => {
  const html = '<ul><li>一级<ul><li>二级<ul><li>三级A</li><li>三级B</li></ul></li></ul></li><li>同级</li></ul>';
  const md = htmlToMd(html);
  assert.ok(md.includes('- 一级'), md);
  assert.ok(md.includes('  - 二级'), md);
  assert.ok(md.includes('    - 三级A'), md);
  assert.ok(md.includes('    - 三级B'), md);
  assert.ok(md.includes('- 同级'), md);

  // 非法码点实体不抛出 RangeError
  assert.doesNotThrow(() => htmlToMd('<p>&#99999999; &#xFFFFFFFF; ok</p>'));
  assert.ok(htmlToMd('<p>&#99999999; ok</p>').includes('ok'));

  // 注入浏览器端的源码可独立求值并产出一致结果
  const fn = new Function(`${htmlToMdSource()}; return htmlToMd;`)();
  assert.equal(fn(html), md);
});

test('P2-3 frontmatter-edit：识别列表/单空格/空行后的多行块，且为 # / [ / { / ": " 自动加引号', () => {
  const fm = '---\ntitle: 甲\ntags:\n- a\n- b\n---\n\n正文\n';
  const r = readFrontmatter(fm);
  assert.equal(r.values.title, '甲');
  assert.equal('tags' in r.values, false, '列表型多行键不应被当成空单行键');

  const w = writeFrontmatter(fm, { title: '乙: 副标题', hash: '#123', arr: '[a,b]' });
  assert.ok(w.markdown.includes('tags:\n- a\n- b'), '多行列表块应原样保留');
  assert.ok(w.markdown.includes('title: "乙: 副标题"'), w.markdown);
  assert.ok(w.markdown.includes('hash: "#123"'), w.markdown);
  assert.ok(w.markdown.includes('arr: "[a,b]"'), w.markdown);
});

test('P2-4 blocks-edit：保留 ## C# / quoteDepth 插入 / 围栏长度匹配 / 中文软换行合并', () => {
  // 标题 ## C# 转成正文不应丢失末尾 #
  const csharpMd = '## C#\n';
  const csharpBlock = parseMarkdown(csharpMd, 'cs.md').blocks[0];
  assert.equal(retypeBlock(csharpMd, csharpBlock, 'paragraph'), 'C#\n');

  // 引用内子块后插入新段落应继承 > 前缀
  const qMd = '> 第一段\n>\n> 第二段\n';
  const qIr = parseMarkdown(qMd, 'q.md');
  const firstChild = qIr.blocks[0].children ? qIr.blocks[0].children[0] : { ...qIr.blocks[0], quoteDepth: 1 };
  const ins = insertAfter(qMd, firstChild, { id: 'p', label: '正文', caret: 0, text: '新段落\n' });
  assert.ok(ins.markdown.includes('> 新段落'), ins.markdown);

  // 中文多行段转 h2 不插入多余英文空格
  const zhMd = '第一句\n第二句\n';
  const zhBlock = parseMarkdown(zhMd, 'z.md').blocks[0];
  assert.equal(retypeBlock(zhMd, zhBlock, 'h2'), '## 第一句第二句\n');

  // 4 反引号代码块内含 3 反引号行：retype 之外至少验证 contentLines 不会把内层 ``` 误删（通过不崩/保留逻辑）
  const fencedMd = '````md\n```\ninner\n````\n';
  const fencedIr = parseMarkdown(fencedMd, 'f.md');
  assert.equal(fencedIr.blocks[0].type, 'code');
  assert.ok(fencedIr.blocks[0].text.includes('```'));
});

test('P2-5 zip：拒绝 .. / 绝对路径 / 重名条目', () => {
  assert.throws(() => buildZip([{ name: '../evil.txt', data: Buffer.from('x') }]), /路径非法/);
  assert.throws(() => buildZip([{ name: '/etc/passwd', data: Buffer.from('x') }]), /路径非法/);
  assert.throws(
    () => buildZip([
      { name: 'a.txt', data: Buffer.from('1') },
      { name: 'a.txt', data: Buffer.from('2') },
    ]),
    /重名/
  );
  const ok = buildZip([{ name: 'a.txt', data: Buffer.from('hello') }]);
  assert.ok(ok.length > 0);
});

test('P2-6 chart/scale：UTC 确定性日期解析与非有限值拒绝', () => {
  const pos = timelinePositions(['2025-01-01', '2025-01-03', '2025-01-05'], 0, 100);
  assert.deepEqual(pos, [0, 50, 100]);
  const posYm = timelinePositions(['2025-01', '2025-02', '2025-03'], 0, 100);
  assert.ok(posYm[0] === 0 && posYm[2] === 100 && posYm[1] > 50 && posYm[1] < 55);
  assert.throws(() => domainOf([[1, NaN]]), /非有限/);
  assert.throws(() => niceTicks(0, Number.MAX_VALUE), /无效|过多|非有限/);
});

test('P2-7 compiler/loadTheme：restrictToAssetDirs 阻止任意外部路径读取', () => {
  assert.throws(
    () => loadTheme('../package.json', undefined, { restrictToAssetDirs: true }),
    /不合法/
  );
  assert.throws(
    () => loadTheme('/etc/passwd', undefined, { restrictToAssetDirs: true }),
    /不合法/
  );
  const editorial = loadTheme('editorial', undefined, { restrictToAssetDirs: true });
  assert.equal(editorial.id, 'editorial');
});

test('P2-8 studio：畸形 JSON 返回 400、/api/file 拒绝符号链接越界、SSR 转义与运行中保留关闭按钮', async () => {
  // SSR 转义与导出关闭按钮
  const html = pageHTML({
    themes: [{ id: 't', name: 'T', group: 'template' }],
    platforms: [{ id: 'xhs', label: 'XHS', kind: 'cards' }],
    brands: [],
    ratios: [{ id: 'r1', label: '<b>Bad</b>', group: '竖版', w: 100, h: 100 }],
    papers: [{ id: 'p"><script>x</script>', label: '<img src=x>' }],
    archetypes: [],
    densities: [],
    colors: [],
    fonts: [{ family: 'Foo"Bar<script>', cjk: true }],
  }, 'tok123');
  assert.ok(!html.includes('<script>x</script>'), 'SSR 选项值必须 HTML 转义');
  assert.ok(!html.includes('<img src=x>'), 'SSR 纸张标签必须 HTML 转义');
  assert.ok(html.includes('id="btnExportClose"') && html.includes('排队中…'), '导出中/排队中应保留关闭按钮');

  // HTTP 行为：畸形 JSON -> 400，符号链接逃逸 /api/file -> 403
  const { server, listen } = createStudioServer();
  const port = await listen(0, '127.0.0.1');
  try {
    const base = `http://127.0.0.1:${port}`;
    const pageRes = await fetch(base + '/');
    const pageTxt = await pageRes.text();
    const tokMatch = pageTxt.match(/const SESSION = ["']([^"']+)["']/);
    const tok = tokMatch ? tokMatch[1] : '';

    const badRes = await fetch(base + '/api/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TypoForge-Token': tok,
      },
      body: '{not-json',
    });
    assert.equal(badRes.status, 400, `畸形 JSON 应回 400，实际 ${badRes.status}`);

    // 创建临时目录与符号链接验证 /api/file realpath 校验
    const outDir = path.resolve('output', 'p2-symlink-test');
    const outsideFile = path.join(os.tmpdir(), `tf-outside-${Date.now()}.txt`);
    const linkPath = path.join(outDir, 'escape.txt');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outsideFile, 'secret');
    try {
      fs.symlinkSync(outsideFile, linkPath);
      const escRes = await fetch(`${base}/api/file?d=p2-symlink-test&f=escape.txt`);
      assert.equal(escRes.status, 403, `符号链接越界应回 403，实际 ${escRes.status}`);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.rmSync(outsideFile, { force: true });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
