// 图表引擎测试：契约 / 不变量 / 确定性 SVG
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseChart, chartToSVG, chartHeight } = require('../dist/chart');
const { loadTheme } = require('../dist/compiler');

const CSV = {
  bar: '季度,活跃用户,新增用户\nQ1,120,34\nQ2,158,51\nQ3,201,66\nQ4,256,80',
  line: '月份,营收\n1月,120\n2月,158\n3月,201',
  pie: '品类,占比\nA,45\nB,30\nC,25',
  timeline: '日期,迭代\n2024-01,1\n2024-03,2\n2024-06,3',
  'stacked-bar': '季度,A,B\nQ1,120,45\nQ2,158,51',
};

test('图表：五种类型都能从 CSV 解析', () => {
  for (const [type, raw] of Object.entries(CSV)) {
    const spec = parseChart(raw, `chart ${type}`);
    assert.equal(spec.type, type);
    assert.ok(spec.categories.length > 0, `${type} 无分类`);
    assert.ok(spec.series.length > 0, `${type} 无系列`);
  }
});

test('图表：不变量逐值校验，非法数据明确报错', () => {
  assert.throws(() => parseChart('a,b\n1,2,3', 'chart bar'), /列数|不匹配/);
  assert.throws(() => parseChart('a,b\n1,xyz', 'chart bar'), /数值/);
  assert.throws(() => parseChart('a,b\n1,-5', 'chart pie'), /负/);
  assert.throws(() => parseChart('a\n1', 'chart nosuchtype'), /未知图表类型/);
});

test('图表：一行多 key=value 选项都被识别（回归：曾吞掉 unit）', () => {
  const spec = parseChart('title=季度活跃 unit=万\n季度,A\nQ1,120', 'chart bar');
  assert.equal(spec.options.title, '季度活跃');
  assert.equal(spec.options.unit, '万');
});

test('图表：SVG 两次生成字节一致，且不含随机/时间戳', () => {
  const token = loadTheme('editorial');
  const spec = parseChart(CSV.bar, 'chart bar');
  const a = chartToSVG(spec, token, 900, 460);
  const b = chartToSVG(spec, token, 900, 460);
  assert.equal(a, b);
  assert.ok(!/NaN|Infinity|undefined/.test(a), 'SVG 含非法值');
  assert.ok(!/\b\d{13}\b/.test(a), 'SVG 含 13 位时间戳');
});

test('图表：配色随主题变化（与正文同源）', () => {
  const ed = chartToSVG(parseChart(CSV.bar, 'chart bar'), loadTheme('editorial'), 900, 460);
  const sw = chartToSVG(parseChart(CSV.bar, 'chart bar'), loadTheme('swiss'), 900, 460);
  assert.notEqual(ed, sw, '换主题后图表未变化');
  const edFill = (ed.match(/fill="(#[0-9A-Fa-f]{6})"/) || [])[1];
  const swFill = (sw.match(/fill="(#[0-9A-Fa-f]{6})"/) || [])[1];
  assert.notEqual(edFill, swFill, '强调色未随主题变化');
});

test('图表：饼图每个扇区颜色互不相同（回归：曾全黑）', () => {
  const token = loadTheme('editorial');
  const svg = chartToSVG(parseChart(CSV.pie, 'chart pie'), token, 900, 500);
  const fills = [...svg.matchAll(/<path[^>]*fill="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1]);
  assert.ok(fills.length >= 3, '饼图扇区不足');
  assert.equal(new Set(fills).size, fills.length, `扇区颜色重复：${fills.join(',')}`);
  assert.ok(!fills.includes('#000000'), '扇区出现纯黑');
});

test('图表：高度估算确定且为正（layout 与 renderer 共用）', () => {
  const token = loadTheme('editorial');
  for (const raw of Object.values(CSV)) {
    const h = chartHeight(parseChart(raw, 'chart bar'), token);
    assert.ok(h > 200, `图表高度过小：${h}`);
    assert.equal(h, chartHeight(parseChart(raw, 'chart bar'), token));
  }
});
