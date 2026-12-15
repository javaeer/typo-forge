// A4 MCP 工具定义单一真相源：tools/list 必须直接透出 TOOLS，不再重复一份。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mcp = fs.readFileSync(path.join(root, 'src/mcp.ts'), 'utf-8');

test('MCP tools/list 直接使用 TOOLS，无重复定义', () => {
  assert.match(mcp, /tools:\s*TOOLS/, 'tools/list 应直接透出 TOOLS 常量');
  // 五个工具名各只出现一次（在 TOOLS 定义里）；tools/list 里不再重复
  for (const name of ['typoforge_render', 'typoforge_preview', 'typoforge_themes', 'typoforge_chart']) {
    const count = (mcp.match(new RegExp(`name:\\s*'${name}'`, 'g')) || []).length;
    assert.equal(count, 1, `${name} 只应定义一次，实际 ${count} 次`);
  }
});

test('MCP 平台 enum 来自运行时真相源（supportedPlatforms）', () => {
  assert.match(mcp, /enum:\s*supportedPlatforms\(\)/, 'render 工具的 platform enum 应取自运行时平台表');
  // 不应再有写死的 4 平台 enum
  assert.doesNotMatch(mcp, /\['xhs'\s*,\s*'wechat'\s*,\s*'x'\s*,\s*'pdf'\]/, '不应写死平台列表');
});
