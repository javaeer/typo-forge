// A5 行内编码单一真相源：行内语法只在 inline.ts 实现，其他模块不得自建行内解析。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inline = fs.readFileSync(path.join(root, 'src/inline.ts'), 'utf-8');
const parser = fs.readFileSync(path.join(root, 'src/parser.ts'), 'utf-8');
const adapters = fs.readFileSync(path.join(root, 'src/adapters.ts'), 'utf-8');

test('A5 行内引擎是唯一真相源：parser 只调 renderInline，不自建行内解析', () => {
  assert.match(parser, /import \{ renderInline[^}]*\} from '\.\/inline'/, 'parser 应从 inline.ts 引入行内渲染');
  assert.doesNotMatch(parser, /function renderInline/, 'parser 不应重复定义行内渲染');
  assert.ok((parser.match(/renderInline\(/g) || []).length >= 5, 'parser 各处行内内容都走 renderInline');
});

test('A5 inline.ts 同时提供 HTML 渲染与纯文本降级两条出口', () => {
  assert.match(inline, /export function renderInline/, '应有 renderInline');
  assert.match(inline, /export function htmlToPlain/, '应有 htmlToPlain');
  assert.match(inline, /export function escapeHtml/, '应有 escapeHtml');
});

test('A5 降级出口有明确分工说明，不再是无注释的隐性契约', () => {
  assert.match(adapters, /A5：行内内容的编码规则集中在 inline\.ts/, 'stripTags 应注明与 inline.ts 的分工');
});
