// v3.0 审计 B 批守门：无损表单与带注释/嵌套 YAML 往返
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../dist/parser.js';
import { formOf, validateForm, applyForm } from '../dist/block-forms.js';
import { readFrontmatter, writeFrontmatter } from '../dist/frontmatter-edit.js';

test('脚注表单读/写：缩进续行、Unicode ID、分散脚注之间正文零损', () => {
  const md = [
    '---', 'title: 测试', '---',
    '正文开头',
    '',
    '[^注1]: 中文编号',
    '  第一行续行',
    '  第二行续行',
    '',
    '中间正文 A',
    '中间正文 B',
    '中间正文 C',
    '',
    '[^2]: 文末脚注',
    '',
  ].join('\n');
  const ir = parseMarkdown(md);
  const fb = ir.blocks.find((b) => b.type === 'footnotes');
  const f = formOf(fb, md);
  assert.equal(f.items[0].id, '注1');
  assert.equal(f.items[0].text, '中文编号 第一行续行 第二行续行');
  const next = validateForm({ ...f, items: [{ id: '注1', text: '改过的中文脚注' }, { id: '2', text: '文末脚注' }] }, 'footnotes');
  const out = applyForm(md, fb, next).markdown;
  assert.match(out, /^---\ntitle: 测试\n---\n/);
  for (const s of ['正文开头', '中间正文 A', '中间正文 B', '中间正文 C']) assert.ok(out.includes(s));
  assert.ok(out.includes('[^注1]: 改过的中文脚注'));
  assert.ok(out.includes('[^2]: 文末脚注'));
  // 再读回表单往返稳定
  const f2 = formOf(parseMarkdown(out).blocks.find((b) => b.type === 'footnotes'), out);
  assert.equal(applyForm(out, parseMarkdown(out).blocks.find((b) => b.type === 'footnotes'), f2).markdown, out);
});

test('frontmatter 往返：# 注释与未知多行 YAML 原样保留，非空值原地替换', () => {
  const md = [
    '---',
    '# 这是标题注释',
    'title: 原文档',
    'date: 2026-01-01',
    '',
    'nested:',
    '  a: 1',
    '  b: 2',
    '# 尾部注释',
    '---',
    '',
    '# 正文',
  ].join('\n');
  const cur = readFrontmatter(md);
  assert.equal(cur.values.title, '原文档');
  assert.equal(cur.values.date, '2026-01-01');
  const r = writeFrontmatter(md, { ...cur.values, title: '新文档' });
  assert.equal(r.changed, true);
  assert.ok(r.markdown.includes('# 这是标题注释'));
  assert.ok(r.markdown.includes('nested:\n  a: 1\n  b: 2'));
  assert.ok(r.markdown.includes('# 尾部注释'));
  assert.ok(r.markdown.includes('title: 新文档'));
  assert.ok(r.markdown.includes('date: 2026-01-01'));
  assert.ok(r.diagnostics.some((d) => d.rule === 'FM-WARN' && /嵌套\/多行 YAML/.test(d.message)));
  assert.equal(writeFrontmatter(r.markdown, { ...cur.values, title: '新文档' }).changed, false);
});

test('frontmatter 留空仅删对应键，注释与未知块不丢', () => {
  const md = '---\n# 注释\ntitle: 甲\nfooter: 乙\n---\n\n正文';
  const cur = readFrontmatter(md);
  const r = writeFrontmatter(md, { title: '甲', footer: '' });
  assert.equal(r.markdown, '---\n# 注释\ntitle: 甲\n---\n\n正文');
});
