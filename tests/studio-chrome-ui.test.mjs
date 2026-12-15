// Studio 页眉页脚三态控件的 UI 交互回归测试
//
// 真实 bug：用户选「自定义」时，输入框还是空的 → read() 把 S[key] 写成 ''
// （自定义空串在数据层等价于移除），紧接着 mode.onchange 调 syncControls()，
// chromeSync 拿 S[key]='' 反推 → 把下拉弹回「移除」、把输入框 disabled。
// 现象：一选自定义就跳回移除、输入框变灰，功能根本没法用。
//
// 修法：编辑回调（mode.onchange / text.oninput / text.onchange）一律不调
// syncControls()；UI 选中态由 DOM 持有，只在 reset / 载入 / 模板切换时从数据重建。
// 徽章也改读 DOM 的 .value，不读 S[key]（否则自定义空串会显示成「移除」）。
//
// 这里没有 DOM 运行环境（项目刻意不引 jsdom 以保持确定性），用静态断言守住
// 这两条不变量：编译产物的绑定函数与徽章函数必须符合约定，否则回归。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// A1 拆分后前端 JS 在 dist/studio/page.js（studio.js 只剩服务逻辑）
const studioJS = readFileSync(path.join(root, 'dist/studio/page.js'), 'utf8');

// 抽取 chromeBind 函数体：从声明到三个事件绑定结束
function bindBody() {
  const i = studioJS.indexOf('const chromeBind =');
  assert.ok(i >= 0, '应能找到 chromeBind 定义');
  const j = studioJS.indexOf("chromeBind('header'", i);
  assert.ok(j > i, '应能找到 chromeBind 调用');
  return studioJS.slice(i, j);
}

function badgeBody() {
  const i = studioJS.indexOf('function updateBadges()');
  assert.ok(i >= 0, '应能找到 updateBadges 定义');
  const j = studioJS.indexOf('function schedule()', i);
  assert.ok(j > i, '应能找到 updateBadges 结束位置');
  return studioJS.slice(i, j);
}

test('编辑回调不得调用 syncControls —— 否则自定义空串会被反推成移除并禁用输入框', () => {
  const body = bindBody();
  for (const line of body.split('\n')) {
    if (/onchange\s*=/.test(line) || /oninput\s*=/.test(line)) {
      assert.equal(
        /syncControls\s*\(/.test(line), false,
        `事件绑定行不得调用 syncControls：${line.trim()}`
      );
    }
  }
});

test('自定义分支允许空串，不再把空输入写成移除态常数', () => {
  const body = bindBody();
  // 修复后自定义分支直接赋值 trim()，不再用 `=== '' ? '' :` 把空串当移除
  assert.match(body, /else\s+S\[key\]\s*=\s*text\.value\.trim\(\)/,
    '自定义分支应直接取输入框值（含空串），由数据层统一按三态处理');
});

test('三态控件齐全：页眉 / 封面标识 / 页脚 / 页码 / 编号五组都绑定了 mode 与 text', () => {
  for (const key of ['header', 'coverKicker', 'footer', 'pageNumber', 'pageCode']) {
    assert.match(studioJS, new RegExp(`chromeBind\\('${key}',`), `缺少 ${key} 的绑定`);
  }
});

test('徽章读 DOM 选中态而非 S[key] —— 自定义空串才不会被显示成移除', () => {
  const body = badgeBody();
  assert.match(body, /\['headerMode', 'header'\]/, '徽章应列到 headerMode 控件 id');
  assert.match(body, /pageNumberMode/, '徽章应包含页码控件');
  assert.match(body, /pageCodeMode/, '徽章应包含编号控件');
  assert.match(body, /\$\(id\)\.value/, '徽章应通过 $(id).value 读 DOM 选中态');
  assert.equal(/S\.header/.test(body), false, '徽章不应再从 S.header 反推');
});

test('同步重建仍保留 chromeSync —— reset / 载入 / 模板切换能正确回到数据态', () => {
  // 编辑路径不调 syncControls，但初始化与重置路径必须仍能重建 UI（含把三态数据写回下拉）
  assert.match(studioJS, /const chromeSync = /, 'syncControls 内部仍须有 chromeSync 用于重建');
  assert.match(studioJS, /chromeSync\('header', 'headerMode', 'headerText'\)/);
  assert.match(studioJS, /S\.header = undefined; S\.footer = undefined; S\.coverKicker = undefined;/,
    '重置按钮仍应清空三态');
});
