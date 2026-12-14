// 页眉 / 页脚 / 封面标识文案覆盖测试
//
// 用户质疑：页眉写死 "REPORT / 报告"、封面写死 "FEATURE / 专题"，想移除或自定义。
// 这一组守住三条：
//   ① 默认路径逐字节不变（kicker 仍是 FEATURE / 专题、页眉仍是主题 brand）
//   ② 三态语义：undefined=跟随、''=移除、非空=自定义，三者都要真的生效
//   ③ CLI / Studio 两条入口与渲染层同构，等价命令可复现
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { loadTheme, compileToPlan } = require(path.join(root, 'dist/compiler'));
const { withRecipe } = require(path.join(root, 'dist/design/factory'));
const { applyOverrides } = require(path.join(root, 'dist/design/override'));
const { buildHTML } = require(path.join(root, 'dist/renderer'));
const { normalizeState, stateToOptions, stateToCli, summarize } = require(path.join(root, 'dist/studio-options'));

const MD = '# 我的报告\n\n正文一段。\n';
const base = () => withRecipe(loadTheme('editorial'));

function html(ov) {
  const { token } = applyOverrides(base(), ov || {});
  const { plan } = compileToPlan(MD, token);
  const slots = plan.pages[0].map((x) => ({ block: x.block, variant: x.variant, estimated: x.estimated }));
  return buildHTML(slots, token, 1, 1, 1);
}

test('默认：封面 kicker 与页眉保持原文案（字节不变契约）', () => {
  const out = html({});
  assert.equal(out.includes('FEATURE / 专题'), true, '默认必须仍是 FEATURE / 专题');
  assert.equal(out.includes('TYPOFORGE / 印造'), true, '默认页眉仍是主题 brand');
  assert.equal((out.match(/class="kicker"/g) || []).length, 1);
});

test('移除封面 kicker：kicker 消失，标题与正文仍在', () => {
  const out = html({ coverKicker: '' });
  assert.equal((out.match(/class="kicker"/g) || []).length, 0, '移除后不该有 kicker div');
  assert.equal(out.includes('FEATURE / 专题'), false);
  assert.equal(out.includes('我的报告'), true, '标题不能跟着一起没');
  assert.equal(out.includes('正文一段。'), true, '正文不能受影响');
});

test('自定义封面 kicker：文案被替换', () => {
  const out = html({ coverKicker: '资本主义专题' });
  assert.equal(out.includes('资本主义专题'), true);
  assert.equal(out.includes('FEATURE / 专题'), false);
});

test('移除页眉：左段空 span 占位，页码留在右端', () => {
  const out = html({ header: '' });
  assert.match(out, /<div class="chrome"><span><\/span><span>1 \/ 1<\/span><\/div>/, '空 span 保位，页码不跑位');
  assert.equal(out.includes('TYPOFORGE / 印造'), false);
});

test('移除页脚：左段空，TF 编号仍在', () => {
  const out = html({ footer: '' });
  assert.match(out, /<div class="footer"><span><\/span><span>TF·01<\/span><\/div>/);
  assert.equal(out.includes('确定性排版'), false, '主题默认页脚文案不该还在');
});

test('自定义页眉页脚：文案被替换，页码/TF 保留', () => {
  const out = html({ header: 'ACME / 内部', footer: '仅供内部传阅' });
  assert.equal(out.includes('ACME / 内部'), true);
  assert.equal(out.includes('仅供内部传阅'), true);
  assert.match(out, /<span>1 \/ 1<\/span>/);
  assert.match(out, /<span>TF·01<\/span>/);
});

test('三态相互独立：改一项不影响另外两项', () => {
  const onlyHeader = html({ header: 'H' });
  assert.equal(onlyHeader.includes('FEATURE / 专题'), true, '改页眉不该动封面');
  assert.equal(onlyHeader.includes('确定性排版'), true, '改页眉不该动页脚');
  const rmKicker = html({ coverKicker: '' });
  assert.equal(rmKicker.includes('TYPOFORGE / 印造'), true, '移除封面不该动页眉');
});

test('Studio 归一化三态：键不存在=undefined、空串=移除、非空=文案', () => {
  assert.equal(normalizeState({}).header, undefined);
  assert.equal(normalizeState({ header: '' }).header, '');
  assert.equal(normalizeState({ header: 'ACME' }).header, 'ACME');
  assert.equal(normalizeState({ coverKicker: '' }).coverKicker, '');
  assert.equal(normalizeState({ footer: '内部' }).footer, '内部');
  // 超长非法值丢弃为 undefined
  assert.equal(normalizeState({ header: 'x'.repeat(300) }).header, undefined);
});

test('Studio → ApplyOptions：三态原样透传', () => {
  const st = normalizeState({ header: '', footer: '页脚X', coverKicker: '封面X' });
  const o = stateToOptions(st);
  assert.equal(o.header, '');
  assert.equal(o.footer, '页脚X');
  assert.equal(o.coverKicker, '封面X');
  // 未设置的字段保持 undefined，不污染默认路径
  const o2 = stateToOptions(normalizeState({}));
  assert.equal(o2.header, undefined);
  assert.equal(o2.footer, undefined);
  assert.equal(o2.coverKicker, undefined);
});

test('等价命令：移除用空串参数，自定义用引号，跟随不写', () => {
  const rm = stateToCli(normalizeState({ header: '', coverKicker: '' }), 'doc.md');
  assert.match(rm, /--header ''/, '移除必须还原成空串参数');
  assert.match(rm, /--cover-kicker ''/);
  const custom = stateToCli(normalizeState({ footer: '内部 资料' }), 'doc.md');
  assert.match(custom, /--footer "内部 资料"/, '含空格的文案要加引号');
  const follow = stateToCli(normalizeState({}), 'doc.md');
  assert.equal(/--header|--footer|--cover-kicker/.test(follow), false, '跟随时不该出现这些参数');
});

test('摘要：移除与自定义都能在状态栏区分', () => {
  const txt = summarize(normalizeState({ header: '', footer: '内部', coverKicker: '' })).join(' ');
  assert.match(txt, /无页眉/);
  assert.match(txt, /无封面标识/);
  assert.match(txt, /页脚/);
});

// ---- 页码 / TF 编号右段（客户截图质疑的第二处：1 / 8 与 TF·01 写死去不掉）----

test('默认字节不变：页码 n / total 与 TF·nn 保持原文案', () => {
  const out = html({});
  assert.match(out, /<span>1 \/ 1<\/span>/, '默认页码仍是 n / total');
  assert.match(out, /<span>TF·01<\/span>/, '默认编号仍是 TF·01');
});

test('移除页码：右段整段消失（连 span 都不留），左段不受影响', () => {
  const out = html({ pageNumber: '' });
  assert.equal(out.includes('1 / 1'), false, '页码文字该消失');
  assert.match(out, /<div class="chrome"><span>TYPOFORGE \/ 印造<\/span><\/div>/, '页眉左段仍在');
});

test('移除 TF 编号：右段消失，页脚左段仍在', () => {
  const out = html({ pageCode: '' });
  assert.equal(out.includes('TF·01'), false, '编号该消失');
  assert.match(out, /<div class="footer"><span>确定性排版 · 纯规则生成<\/span><\/div>/, '页脚左段仍在');
});

test('自定义页码模板：{n} / {total} 占位被替换', () => {
  const out = html({ pageNumber: '第 {n}/{total} 页' });
  assert.equal(out.includes('第 1/1 页'), true);
  assert.equal(out.includes('1 / 1'), false);
});

test('自定义编号模板：{n} 占位被替换', () => {
  const out = html({ pageCode: 'P{n}' });
  assert.equal(out.includes('P1'), true);
  assert.equal(out.includes('TF·01'), false);
});

test('六项全移除：页眉页脚两行都无文案', () => {
  const out = html({ header: '', footer: '', coverKicker: '', pageNumber: '', pageCode: '' });
  assert.equal(out.includes('TYPOFORGE'), false);
  assert.equal(out.includes('FEATURE / 专题'), false);
  assert.equal(out.includes('确定性排版'), false);
  assert.equal(out.includes('1 / 1'), false);
  assert.equal(out.includes('TF·01'), false);
});

test('Studio 三态归一化与透传：页码 / 编号同样支持 undefined / 空 / 自定义', () => {
  assert.equal(normalizeState({}).pageNumber, undefined);
  assert.equal(normalizeState({ pageNumber: '' }).pageNumber, '');
  assert.equal(normalizeState({ pageCode: 'P{n}' }).pageCode, 'P{n}');
  const o = stateToOptions(normalizeState({ pageNumber: '第 {n} 页', pageCode: '' }));
  assert.equal(o.pageNumber, '第 {n} 页');
  assert.equal(o.pageCode, '');
});

test('等价命令：页码 / 编号三态还原成 CLI 参数，跟随时不写', () => {
  const rm = stateToCli(normalizeState({ pageNumber: '', pageCode: '' }), 'doc.md');
  assert.match(rm, /--page-number ''/);
  assert.match(rm, /--page-code ''/);
  const tpl = stateToCli(normalizeState({ pageNumber: '第 {n}/{total} 页', pageCode: 'P{n}' }), 'doc.md');
  assert.match(tpl, /--page-number "第 \{n\}\/\{total\} 页"/);
  const follow = stateToCli(normalizeState({}), 'doc.md');
  assert.equal(/--page-number|--page-code/.test(follow), false, '跟随时不该出现页码参数');
});
