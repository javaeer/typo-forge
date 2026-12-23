// v2.5.0 C2 内容与解析正确性：C1–C5、C13–C17、C21
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseMarkdown } from '../dist/parser.js';
import { compileToPlan, loadTheme } from '../dist/compiler.js';
import { buildHTML } from '../dist/renderer/html.js';
import { estimateHeight, splitBlock, safeSentenceCuts, codeVisualLines, blockLineCount, slotGap } from '../dist/layout.js';
import { titleScaleFor } from '../dist/metrics.js';
import { runGeneralRules } from '../dist/check/rules.js';
import { retypeBlock } from '../dist/blocks-edit.js';
import { parseChart } from '../dist/chart/parse.js';

const t = loadTheme('editorial');
const ROOT = process.cwd();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';

test('C1 封面长标题：估算与实绘统一到 scale[4]，不再 scale[5] 估 / scale[4] 画', () => {
  const longTitle = '这是一个非常非常长的封面标题用来触发降档与换行计算的一致性验证并且继续加长到足够三行';
  const md = `# ${longTitle}\n\n正文\n`;
  const { plan, token } = compileToPlan(md, t);
  const cover = plan.pages[0].find((s) => s.variant === 'cover');
  assert.ok(cover, '应有封面块');
  const cw = token.canvas.width - token.space.cardPadding * 2;
  const base = token.type.scale[4];
  const ts = titleScaleFor(longTitle, base, cw);
  assert.ok(ts.scale < 1, `长标题应降档，实际 ${ts.scale}`);
  const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
  const expectedPx = Math.round(base * ts.scale);
  assert.ok(html.includes(`font-size:${expectedPx}px`), `实绘应为 scale[4]*${ts.scale}=${expectedPx}px`);
  const wrongPx = Math.round(token.type.scale[5] * ts.scale);
  assert.equal(html.includes(`font-size:${wrongPx}px`), false, '不得再出现按 scale[5] 计算的字号');
});

test('C2 <br> 分段估高：多行短标签不再被按总宽估成 1 行', () => {
  const md = '**时令条**：腊月下句 · 备年食\n**章眉**：会宁剪纸 · 国家级非遗\n**尾条**：三行并列\n';
  const b = parseMarkdown(md, 'x.md').blocks[0];
  assert.ok(b.text.includes('<br>'), b.text);
  const cw = t.canvas.width - t.space.cardPadding * 2;
  const body = t.type.scale[2];
  const h = estimateHeight({ block: b, variant: 'prose' }, t);
  const expected = 3 * body * t.type.lineHeight + slotGap(t);
  assert.equal(h, expected, `三行短标签应估 3 行，实际 ${h} vs ${expected}`);
  assert.equal(blockLineCount('甲<br>乙', body, cw), 2);
  assert.equal(blockLineCount('甲<br/>乙<br />丙', body, cw), 3);
  // 无 <br> 时与 wrapLines 完全一致（默认路径不变）
  assert.equal(blockLineCount('普通一段话', body, cw), 1);
});

test('C3 加粗标签换行规则收窄：普通续行以 **粗体** 开头不再被误断', () => {
  const one = (s) => parseMarkdown(s, 'x.md').blocks[0];
  assert.equal(one('这是一段普通文字\n**重点** 在这里继续').text.includes('<br>'), false, '普通续行不得断行');
  assert.equal(one('第一行\n**Note**: 英文标签但上一行不是标签').text.includes('<br>'), false);
  assert.equal(one('**标签**：内容\n普通续行').text.includes('<br>'), false);
  assert.equal(
    one('**时令条**：腊月下句\n**章眉**：会宁剪纸').text,
    '<strong>时令条</strong>：腊月下句<br><strong>章眉</strong>：会宁剪纸',
  );
  assert.equal(one('**小标题**\n正文接在后面').text, '<strong>小标题</strong><br>正文接在后面');
});

test('C4 HTML 安全拆句：切点不腰斩标签/属性/实体，跨标签自动补齐闭合与重开', () => {
  const html = '<a href="https://x.com/?a=1;b=2">甲。乙。</a>丙。丁。';
  const cuts = safeSentenceCuts(html);
  assert.ok(cuts.length >= 2);
  for (const c of cuts) {
    const head = html.slice(0, c.at) + c.closes;
    const tail = c.opens + html.slice(c.at);
    assert.equal((head.match(/<a /g) || []).length, (head.match(/<\/a>/g) || []).length, `head 标签未闭合：${head}`);
    assert.equal((tail.match(/<\/a>/g) || []).length, (tail.match(/<a /g) || []).length, `tail 标签未重开：${tail}`);
  }
  // 实体中间不得成为切点
  const ent = safeSentenceCuts('甲&amp;乙。丙。');
  for (const c of ent) assert.equal(ent.some((x) => x.at > 2 && x.at < 7), false);

  const strong = safeSentenceCuts('<strong>第一句。第二句。</strong>');
  assert.ok(strong.length >= 1);
  assert.ok(strong.every((c) => c.closes === '</strong>' && c.opens === '<strong>'), JSON.stringify(strong));

  // splitBlock 走安全切点：长段落拆开后每片都保留完整标签
  const long = `**${'这是一个足够长的句子用来把段落撑到需要拆分。'.repeat(12)}**`;
  const block = parseMarkdown(long + '\n', 'x.md').blocks[0];
  const parts = splitBlock(block, t, 260);
  assert.ok(parts, '长段落应可拆');
  for (const p of [parts.head, parts.tail]) {
    assert.equal((p.text.match(/<strong>/g) || []).length, (p.text.match(/<\/strong>/g) || []).length, p.text.slice(0, 80));
  }
  assert.ok(parts.head.text.endsWith('</strong>'), 'head 应闭合 strong');
  assert.ok(parts.tail.text.startsWith('<strong>'), 'tail 应重开 strong');
});

test('C5 代码块长行按视觉行估高与拆分（pre-wrap 折行不再漏算）', () => {
  const longLine = 'const result = await compile(markdown, { theme: "editorial", platform: "xhs", outDir: "output-all/very/long/path" });';
  const small = t.type.scale[0];
  const cw = t.canvas.width - t.space.cardPadding * 2;
  const vis = codeVisualLines(longLine, small, cw - 72);
  assert.ok(vis.length >= 2, `长行应折成多行，实际 ${vis.length}`);
  const md = '```ts\n' + longLine + '\n```\n';
  const block = parseMarkdown(md, 'x.md').blocks[0];
  const h = estimateHeight({ block, variant: 'code-block' }, t);
  const expected = vis.length * small * 1.6 + 72 + slotGap(t);
  assert.equal(Math.round(h), Math.round(expected));

  // 拆分：视觉行边界，head+tail 可还原原文（行边界处补回换行）
  const many = Array.from({ length: 12 }, (_, i) => `${i} ${longLine}`).join('\n');
  const codeBlock = parseMarkdown('```ts\n' + many + '\n```\n', 'x.md').blocks[0];
  const parts = splitBlock(codeBlock, t, 400);
  assert.ok(parts, '长代码块应可拆');
  const restored = parts.head.text.endsWith('\n') ? parts.head.text + parts.tail.text : parts.head.text + '\n' + parts.tail.text;
  assert.equal(restored, many, '按视觉行边界切分不得丢字或多字');
  assert.equal(parts.tail.codeContinued, true);
});

test('C13 frontmatter + 引用内子块：行号含外层偏移，回写定位准确', () => {
  const md = '---\ntitle: "甲"\n---\n\n> 一句普通引用。\n>\n> | 甲 | 乙 |\n> | --- | --- |\n> | 1 | 2 |\n';
  const ir = parseMarkdown(md, 'x.md');
  const quote = ir.blocks[0];
  assert.equal(quote.type, 'quote');
  const para = quote.children.find((c) => c.type === 'paragraph');
  const table = quote.children.find((c) => c.type === 'table');
  assert.ok(para && table, '引用内应有段落与表格子块');
  assert.equal(para.src.start, 4, `引用内段落应在原文件第 5 行（0-based 4），实际 ${para.src.start}`);
  assert.equal(table.src.start, 6, `引用内表格应在原文件第 7 行（0-based 6），实际 ${table.src.start}`);
  // 用该 src 回写：只改这一行，frontmatter 与引用前缀都保住
  const out = retypeBlock(md, para, 'h2');
  assert.equal(out.split('\n')[4], '> ## 一句普通引用。');
  assert.equal(out.split('\n')[0], '---', 'frontmatter 不得被破坏');
  assert.equal(out.split('\n')[7], '> | --- | --- |', '后续子块行号不得错位');
});

test('C14 引用内指令块保留 quoteDepth 与正确行号', () => {
  const md = '---\ntitle: "甲"\n---\n\n> :::stat 87%\n> 一句话说明\n> :::\n';
  const ir = parseMarkdown(md, 'x.md');
  const quote = ir.blocks[0];
  assert.equal(quote.type, 'quote');
  const d = quote.children.find((c) => c.type === 'directive');
  assert.ok(d, '引用内应有指令块');
  assert.equal(d.quoteDepth, 1);
  assert.equal(d.src.start, 4);
  assert.equal(d.src.end, 6);
});

test('C15 围栏与行内代码里的 [^1] 不算脚注定义/引用', () => {
  const md = '正文[^1]。\n\n```md\n[^1]: 代码里的假定义\n[^9]: 也不该生效\n```\n\n行内 `[^7]` 不是引用。\n\n[^1]: 真注文\n';
  const ir = parseMarkdown(md, 'x.md');
  const fn = ir.blocks.find((b) => b.type === 'footnotes');
  assert.ok(fn, '应有脚注块');
  assert.equal(fn.footnotes.length, 1, `只应有 1 条真定义，实际 ${fn.footnotes.length}`);
  assert.equal(fn.footnotes[0].id, '1');
  const fnDiags = (ir.diagnostics || []).filter((d) => d.rule === 'FN-001');
  assert.equal(fnDiags.length, 0, `代码里的 [^9] 不应报 FN-001：${JSON.stringify(fnDiags)}`);
});

test('C16 未闭合代码块产出 MD-001 诊断（check 可见、输出不静默）', () => {
  const md = '# 标题\n\n```js\nconst a = 1;\nconsole.log(a);\n';
  const ir = parseMarkdown(md, 'x.md');
  const diag = (ir.diagnostics || []).find((d) => d.rule === 'MD-001');
  assert.ok(diag, '应有 MD-001 诊断');
  assert.equal(diag.severity, 'warning');
  assert.equal(diag.line, 2);
  assert.equal(ir.blocks.some((b) => b.type === 'code'), true);
  const { plan, token } = compileToPlan(md, t);
  const rules = runGeneralRules(ir, plan, token);
  assert.ok(rules.some((r) => r.rule === 'MD-001'), 'check 规则集应包含 MD-001');
});

test('C17 行内图 data-src 编译期替换为 data URI（PNG/SVG/中文名/引用内）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-c17-'));
  fs.writeFileSync(path.join(dir, '配图.png'), PNG);
  fs.writeFileSync(path.join(dir, '图标.svg'), SVG);
  fs.writeFileSync(path.join(dir, '带 空格.png'), PNG);
  try {
    const md = '文字 ![图](配图.png) 与 ![标](图标.svg) 以及 ![空](<带 空格.png>)。\n\n> 引用里的 ![行内](配图.png) 也要内联\n>\n> ![](图标.svg)\n';
    const { ir, plan, token } = compileToPlan(md, t, 'a.md', { baseDir: dir });
    const para = ir.blocks.find((b) => b.type === 'paragraph');
    assert.ok(para.text.includes('src="data:image/png;base64,'), '行内 PNG 应内联为 data URI');
    assert.ok(para.text.includes('src="data:image/svg+xml;base64,'), '行内 SVG 应内联');
    assert.equal(/(?<![-\w])src="(?!data:)/.test(para.text), false, '不得残留原始相对路径 src');
    const quote = ir.blocks.find((b) => b.type === 'quote');
    assert.ok(quote.children?.length, '引用内应递归出子块');
    const qPara = quote.children.find((c) => c.type === 'paragraph');
    assert.ok(qPara.text.includes('src="data:image/png;base64,'), '引用内行内图也应内联');
    const qImg = quote.children.find((c) => c.type === 'image');
    assert.ok(qImg.image.uri.startsWith('data:image/svg+xml;base64,'), '引用内图片块也应内联');
    const html = buildHTML(plan.pages[0], token, 1, plan.pages.length, 1);
    assert.ok(html.includes('data:image/png;base64,'), '导出 HTML 不得是破图');
    assert.equal(/(?<![-\w])src="配图\.png"/.test(html), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('C21 JSON 图表模式读取 title；MCP chart 传入的 title 注入 spec', async () => {
  const spec = parseChart('{"title":"营收趋势","categories":["甲","乙"],"series":[{"name":"额"}],"values":[[1,2]]}', 'chart bar');
  assert.equal(spec.options.title, '营收趋势');

  const call = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'dist/cli.js'), 'mcp'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP 超时')); }, 15000);
    child.stdout.on('data', (c) => {
      out += c.toString('utf8');
      const line = out.split('\n').find((l) => l.trim());
      if (!line) return;
      clearTimeout(timer);
      child.kill();
      try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
    });
    child.on('error', reject);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'typoforge_chart', arguments: args } }) + '\n');
  });
  const data = JSON.stringify({ categories: ['甲', '乙'], series: [{ name: '额' }], values: [[1, 2]] });
  const r = await call({ type: 'bar', data, title: 'MCP 注入标题' });
  const payload = JSON.parse(r.result.content[0].text);
  assert.ok(payload.svg.includes('MCP 注入标题'), 'SVG 应包含 MCP 传入的标题');
});
