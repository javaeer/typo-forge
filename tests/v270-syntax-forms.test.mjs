// v2.7 语法具象化守门测试：自造语法必有表单 / 往返等价 / 写回不毁源码 / 非法输入报错
//
// 制度性根治（施工图 §5.2）：以后新增任何自造语法，必须同时提供表单入口，
// 否则这份测试会失败 —— 没有表单的语法就是在逼用户手写。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../dist/parser.js';
import {
  formOf, renderFormSource, validateForm, applyForm, formKindOf,
  FORM_KINDS, FORM_LIMITS,
} from '../dist/block-forms.js';
import { editableBlocks } from '../dist/binding.js';
import { MD_BLOCK_SNIPPETS } from '../dist/blocks-edit.js';
import {
  IMAGE_FRAME_KINDS, IMAGE_BORDER_KINDS, IMAGE_SHADOW_KINDS, IMAGE_TONES,
  FRAME_MIN, FRAME_MAX, formatImageFrameArgs, parseImageFrameArgs,
} from '../dist/design/image-frame.js';
import { VALID_TYPES } from '../dist/chart/types.js';
import { writeFrontmatter, readFrontmatter, FM_KNOWN_KEYS } from '../dist/frontmatter-edit.js';

const MD = [
  '# 标题',
  '',
  '![题注 **粗**](./assets/a.png){frame=sticky,tone=yellow,rotate=-3}',
  '',
  ':::stat 87%',
  '说明句',
  '来源：口径',
  ':::',
  '',
  ':::quote 署名',
  '引文第一行 **加粗**',
  '第二行',
  ':::',
  '',
  ':::steps 三步走',
  '1. 第一步',
  '2. 第二步',
  ':::',
  '',
  '```chart bar',
  'title=销量',
  '月份,销量',
  '1月,12',
  '2月,18',
  '```',
  '',
  '| 甲 | 乙 |',
  '| --- | :---: |',
  '| 1 | 2 |',
  '',
  '术语',
  ': 定义',
  '',
  '正文[^1]',
  '',
  '[^1]: 注文',
].join('\n');

const blocksOf = (md) => parseMarkdown(md).blocks;

test('表单覆盖：每种自造语法都有 formOf 且能生成源码', () => {
  const kinds = new Set();
  for (const b of blocksOf(MD)) {
    const k = formKindOf(b);
    if (!k) continue;
    const f = formOf(b, MD);
    assert.ok(f, `${k} 应有表单`);
    assert.equal(f.kind, k);
    kinds.add(k);
    const src = renderFormSource(f);
    assert.ok(src.length > 0, `${k} 应能生成源码`);
  }
  for (const k of FORM_KINDS) assert.ok(kinds.has(k), `样例未覆盖表单种类：${k}`);
});

test('图片帧：全部枚举值可经表单往返，越界数值明确报错', () => {
  for (const kind of IMAGE_FRAME_KINDS) {
    const f = validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { kind } }, 'image');
    const src = renderFormSource(f).join('\n');
    const b = blocksOf(src + '\n').find((x) => x.type === 'image');
    // plain 是默认帧：不写花括号（默认路径逐字节不变），解析后 frame 为 undefined
    const got = b.image.frame ? b.image.frame.kind : 'plain';
    assert.equal(got, kind, `帧 ${kind} 往返丢失`);
  }
  for (const tone of IMAGE_TONES) {
    const f = validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { kind: 'sticky', tone } }, 'image');
    assert.equal(f.frame.tone, tone);
  }
  for (const border of IMAGE_BORDER_KINDS) {
    const f = validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { border } }, 'image');
    assert.equal(f.frame.border, border);
  }
  for (const shadow of IMAGE_SHADOW_KINDS) {
    const f = validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { shadow } }, 'image');
    assert.equal(f.frame.shadow, shadow);
  }
  // 数值边界
  const okRot = validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { kind: 'sticky', rotate: FRAME_MAX.rotate } }, 'image');
  assert.equal(okRot.frame.rotate, FRAME_MAX.rotate);
  assert.throws(() => validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { kind: 'sticky', rotate: FRAME_MAX.rotate + 1 } }, 'image'), /rotate|倾斜|之间/);
  assert.throws(() => validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { kind: 'nope' } }, 'image'), /未知装裱帧/);
  assert.throws(() => validateForm({ kind: 'image', alt: '图', src: './a.png', frame: { border: 'glow' } }, 'image'), /未知外边框/);
});

test('图片帧序列化与解析互逆（键序固定、默认不写花括号）', () => {
  const cases = [
    {},
    { kind: 'sticky' },
    { kind: 'sticky', tone: 'yellow', rotate: -3 },
    { kind: 'plain', border: 'solid' },
    { kind: 'frame', borderWidth: 18, shadow: 'hard' },
  ];
  for (const c of cases) {
    const s = formatImageFrameArgs(c);
    const back = s ? parseImageFrameArgs(s) : {};
    assert.equal(formatImageFrameArgs(back), s, `往返不稳定：${JSON.stringify(c)}`);
  }
  assert.equal(formatImageFrameArgs({}), '', '空帧不应写花括号');
  assert.equal(formatImageFrameArgs({ kind: 'plain' }), 'frame=plain', '显式 plain 须写出以覆盖全局帧（A4）');
  assert.equal(formatImageFrameArgs({ kind: 'plain', border: 'solid' }), 'frame=plain,border=solid');
});

test('指令块与图表：表单往返保持结构等价', () => {
  for (const b of blocksOf(MD)) {
    const k = formKindOf(b);
    if (!k) continue;
    const f = formOf(b, MD);
    const src = renderFormSource(f).join('\n') + '\n';
    const b2 = blocksOf(src).find((x) => formKindOf(x) === k);
    assert.ok(b2, `${k} 重新解析失败`);
    const f2 = formOf(b2, src);
    assert.deepEqual(f2, f, `${k} 往返字段不一致`);
  }
  // 图表五种类型都能生成
  for (const t of VALID_TYPES) {
    const f = validateForm({
      kind: 'chart', chartType: t,
      categories: t === 'timeline' ? ['2026-01', '2026-02'] : ['1月', '2月'],
      series: [{ name: '销量', values: [1, 2] }],
      options: {},
    }, 'chart');
    const src = renderFormSource(f).join('\n') + '\n';
    const b = blocksOf(src).find((x) => x.type === 'chart');
    assert.ok(b, `${t} 图表未生成`);
    assert.equal(b.chart.type, t);
  }
});

test('非法表单输入：一律中文报错，不静默降级', () => {
  const bad = [
    [{ kind: 'image', alt: 'x'.repeat(FORM_LIMITS.alt + 1), src: './a.png' }, 'image', /题注过长/],
    [{ kind: 'image', alt: 'a]b', src: './a.png' }, 'image', /不能有 \]/],
    [{ kind: 'image', alt: '图', src: '' }, 'image', /路径为空/],
    [{ kind: 'stat', value: '87%', label: '' }, 'stat', /说明句不能为空/],
    [{ kind: 'stat', value: '', label: 'x' }, 'stat', /数值不能为空/],
    [{ kind: 'quote', cite: '', text: '  ' }, 'quote', /引文不能为空/],
    [{ kind: 'steps', title: '', items: [] }, 'steps', /至少要有一条/],
    [{ kind: 'steps', title: '', items: ['ok', ''] }, 'steps', /不能为空/],
    [{ kind: 'chart', chartType: 'radar', categories: ['a'], series: [{ name: 's', values: [1] }] }, 'chart', /图表类型取值非法/],
    [{ kind: 'chart', chartType: 'bar', categories: ['a', 'b'], series: [{ name: 's', values: [1] }] }, 'chart', /数值，但类别有/],
    [{ kind: 'chart', chartType: 'bar', categories: ['a'], series: [{ name: 's', values: [Number.NaN] }] }, 'chart', /不是合法数值/],
    [{ kind: 'table', head: [], rows: [] }, 'table', /至少要有一列/],
    [{ kind: 'table', head: ['甲'], rows: [['x'.repeat(FORM_LIMITS.cellLen + 1)]] }, 'table', /过长/],
    [{ kind: 'deflist', items: [] }, 'deflist', /至少要有一项/],
    [{ kind: 'deflist', items: [{ term: '', def: 'x' }] }, 'deflist', /术语不能为空/],
    [{ kind: 'footnotes', items: [] }, 'footnotes', /至少要有一条/],
    [{ kind: 'footnotes', items: [{ id: '1', text: 'a' }, { id: '1', text: 'b' }] }, 'footnotes', /编号重复/],
    [{ kind: 'footnotes', items: [{ id: 'bad id', text: 'a' }] }, 'footnotes', /编号不合法/],
    [{ kind: 'stat', value: '1', label: 'a\nb' }, 'stat', /不能换行/],
    [{ kind: 'image', alt: '图', src: './a.png', frame: { kind: 'sticky' } }, 'stat', /表单类型不匹配/],
  ];
  for (const [form, kind, re] of bad) {
    assert.throws(() => validateForm(form, kind), re, `应拒绝：${JSON.stringify(form).slice(0, 80)}`);
  }
  assert.throws(() => validateForm(null, 'image'), /格式不对/);
  assert.throws(() => validateForm([], 'image'), /格式不对/);
  assert.throws(() => validateForm({ kind: 'unknown' }, 'unknown'), /未知表单类型/);
});

test('写回不毁源码：图片保住语法与装裱、图表保住围栏、定义列表/脚注改得动', () => {
  const ir = parseMarkdown(MD);
  const img = ir.blocks.find((b) => b.type === 'image');
  const f = formOf(img, MD);
  const r1 = applyForm(MD, img, validateForm({ ...f, alt: '新题注', frame: { ...f.frame, rotate: 5 } }, 'image'));
  const line = r1.markdown.split('\n').find((l) => l.startsWith('!['));
  assert.ok(line.includes('![新题注]('), '图片语法丢失');
  assert.ok(line.includes('{frame=sticky,tone=yellow,rotate=5}'), '装裱参数丢失');
  const ir1 = parseMarkdown(r1.markdown);
  assert.equal(ir1.blocks.find((b) => b.type === 'image').image.alt, '新题注');

  const chart = ir.blocks.find((b) => b.type === 'chart');
  const cf = formOf(chart, MD);
  const r2 = applyForm(MD, chart, validateForm({
    ...cf, categories: ['1月', '2月', '3月'], series: [{ name: '销量', values: [12, 18, 25] }],
  }, 'chart'));
  assert.ok(r2.markdown.includes('```chart bar'), '图表围栏丢失');
  const ir2 = parseMarkdown(r2.markdown);
  assert.deepEqual(ir2.blocks.find((b) => b.type === 'chart').chart.values, [[12, 18, 25]]);

  const dl = ir.blocks.find((b) => b.type === 'deflist');
  const df = formOf(dl, MD);
  const r3 = applyForm(MD, dl, validateForm({ ...df, items: [{ term: '术语', def: '新定义' }] }, 'deflist'));
  assert.ok(r3.markdown.includes(': 新定义'), '定义列表改不动');
  assert.equal(parseMarkdown(r3.markdown).blocks.find((b) => b.type === 'deflist').defList[0].def, '新定义');

  const fn = ir.blocks.find((b) => b.type === 'footnotes');
  const ff = formOf(fn, MD);
  const r4 = applyForm(MD, fn, validateForm({ ...ff, items: [{ id: '1', text: '新注文' }] }, 'footnotes'));
  assert.ok(r4.markdown.includes('[^1]: 新注文'), '脚注改不动');

  // 表格：改单元格保住对齐
  const tb = ir.blocks.find((b) => b.type === 'table');
  const tf = formOf(tb, MD);
  const r5 = applyForm(MD, tb, validateForm({ ...tf, rows: [['9', '8']] }, 'table'));
  assert.ok(r5.markdown.includes('| --- | :---: |'), '表格对齐丢失');
  assert.ok(r5.markdown.includes('| 9 | 8 |'));
});

test('引用内的块写回补回 > 前缀', () => {
  const md = '> ![引用里的图](./b.png)\n';
  const ir = parseMarkdown(md);
  const quote = ir.blocks[0];
  const img = quote.children && quote.children.find((c) => c.type === 'image');
  assert.ok(img, '引用内图片应作为子块');
  const f = formOf(img, md);
  const r = applyForm(md, img, validateForm({ ...f, alt: '改了' }, 'image'));
  assert.ok(r.markdown.startsWith('> ![改了]('), '引用前缀丢失：' + r.markdown);
});

test('默认路径：无装裱参数的图片，表单往返不改一个字节', () => {
  const md = '# 标题\n\n![纯题注](./a.png)\n';
  const ir = parseMarkdown(md);
  const img = ir.blocks.find((b) => b.type === 'image');
  const f = formOf(img, md);
  assert.equal(renderFormSource(f)[0], '![纯题注](./a.png)');
  assert.equal(applyForm(md, img, f).markdown, md);
});

test('editableBlocks 带 form：前端据此渲染表单', () => {
  const out = editableBlocks(parseMarkdown(MD).blocks, MD);
  const byType = Object.fromEntries(out.map((x) => [x.type, x]));
  assert.equal(byType.image.form.kind, 'image');
  assert.equal(byType.stat.form.kind, 'stat');
  assert.equal(byType.chart.form.kind, 'chart');
  assert.equal(byType.table.form.kind, 'table');
  assert.equal(byType.paragraph.form, null, '纯文本块不应有表单');
  // 不传 markdown 时也能提取（老调用方兼容）
  const out2 = editableBlocks(parseMarkdown(MD).blocks);
  assert.equal(out2.find((x) => x.type === 'image').form.kind, 'image');
});

test('插入入口与表单同源：全部块片段自身都能解析', () => {
  assert.equal(MD_BLOCK_SNIPPETS.length, 17);
  for (const s of MD_BLOCK_SNIPPETS) {
    const ir = parseMarkdown(s.text, 'snippet.md');
    assert.ok(ir.blocks.length >= 1, `${s.id} 片段解析不出块`);
    const errs = (ir.diagnostics || []).filter((d) => d.severity === 'error');
    assert.equal(errs.length, 0, `${s.id} 片段有解析错误：${JSON.stringify(errs)}`);
  }
});

test('frontmatter 表单写回：不变零字节、留空删键、引号与非法值', () => {
  const md = '# 标题\n\n正文\n';
  const r1 = writeFrontmatter(md, { title: '我的文档', footer: '第 1 期' });
  assert.equal(r1.changed, true);
  assert.equal(r1.markdown, '---\ntitle: 我的文档\nfooter: 第 1 期\n---\n\n# 标题\n\n正文\n');

  // 值未变 → 原串
  const r2 = writeFrontmatter(r1.markdown, { title: '我的文档', footer: '第 1 期' });
  assert.equal(r2.changed, false);
  assert.equal(r2.markdown, r1.markdown);

  // 留空 = 删除该键
  const r3 = writeFrontmatter(r1.markdown, { title: '我的文档', footer: '' });
  assert.equal(r3.markdown, '---\ntitle: 我的文档\n---\n\n# 标题\n\n正文\n');

  // 全部清空 → 删块
  const r4 = writeFrontmatter(r1.markdown, {});
  assert.equal(r4.markdown, '# 标题\n\n正文\n');

  // 无块 + 空值 → 一个字节都不动
  assert.equal(writeFrontmatter(md, {}).markdown, md);
  assert.equal(writeFrontmatter(md, {}).changed, false);

  // 引号值：以引号开头的值要包起来，读回仍是原值
  const r5 = writeFrontmatter(md, { title: '"引号"值' });
  assert.equal(readFrontmatter(r5.markdown).values.title, '"引号"值');

  // 非法键 / 换行 / 超长
  assert.throws(() => writeFrontmatter(md, { 'bad key': 'x' }), /字段名不合法/);
  assert.throws(() => writeFrontmatter(md, { footer: 'a\nb' }), /不能换行/);
  assert.throws(() => writeFrontmatter(md, { footer: 'x'.repeat(400) }), /过长/);
  assert.throws(() => writeFrontmatter(md, { footer: '---' }), /不能是 ---/);

  // 已知键清单与绑定一致（9 个）
  assert.deepEqual(FM_KNOWN_KEYS.map((f) => f.key), ['title', 'date', 'badge', 'series', 'chapter', 'season', 'footer', 'prev', 'next']);
});

test('接口连通：/api/block op=form 与 /api/frontmatter 写回正确', async () => {
  const { createStudioServer } = await import('../dist/studio.js');
  const { listen, server } = createStudioServer();
  try {
    const port = await listen(0);
    const post = async (path, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return { status: r.status, data: await r.json() };
    };
    const md = '# T\n\n![旧题注](./examples/assets/story-cover.svg){frame=sticky,rotate=-3}\n';
    const pv = await post('/api/preview', { markdown: md, state: { theme: 'editorial', platform: 'xhs' } });
    const img = pv.data.outline.find((b) => b.type === 'image');
    assert.ok(img && img.form && img.form.kind === 'image', '预览应返回图片表单');
    const saved = await post('/api/block', {
      markdown: md, state: { theme: 'editorial', platform: 'xhs' }, op: 'form', id: img.id,
      form: { kind: 'image', alt: '新题注', src: img.form.src, frame: { ...img.form.frame, rotate: 4 } },
    });
    assert.equal(saved.status, 200);
    assert.ok(saved.data.markdown.includes('![新题注](./examples/assets/story-cover.svg){frame=sticky,rotate=4}'), '表单写回结果不对：' + saved.data.markdown);

    // 非法表单：服务端必须拒绝（前端校验不是边界）
    const bad = await post('/api/block', {
      markdown: md, state: { theme: 'editorial', platform: 'xhs' }, op: 'form', id: img.id,
      form: { kind: 'image', alt: 'x', src: './a.png', frame: { kind: 'sticky', rotate: 99 } },
    });
    assert.equal(bad.status, 500);
    assert.match(String(bad.data.error || ''), /rotate|之间/);

    const fm = await post('/api/frontmatter', { markdown: md, values: { title: '标题', footer: '页脚' } });
    assert.equal(fm.status, 200);
    assert.ok(fm.data.changed);
    assert.ok(fm.data.markdown.startsWith('---\ntitle: 标题\nfooter: 页脚\n---\n'));
    const noop = await post('/api/frontmatter', { markdown: fm.data.markdown, values: { title: '标题', footer: '页脚' } });
    assert.equal(noop.data.changed, false);
    assert.equal(noop.data.markdown, fm.data.markdown);
  } finally {
    server.close();
  }
});
