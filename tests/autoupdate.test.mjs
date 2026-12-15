/**
 * 自动更新策略测试。
 *
 * 核心要守住的是「legacy 永不自动更新」——10.15 客户一旦被升到 Electron 38
 * 主包，双击就打不开。这是会砸饭碗的错，必须有多层守卫。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
// fileURLToPath 而不是 URL.pathname：后者在 Windows 上是 /D:/...，
// 再经 path.resolve 会拼成 D:\D:\...（CI windows job 踩过）
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { decideUpdatePolicy, RELEASE_URL } = require(path.join(root, 'electron/updater.js'));

test('更新策略：各平台分流正确', () => {
  const win = decideUpdatePolicy({ platform: 'win32' });
  assert.equal(win.enabled, true);
  assert.equal(win.autoInstall, true, 'Windows 支持静默安装，应全自动');
  assert.equal(win.reason, 'win-auto');

  const mac = decideUpdatePolicy({ platform: 'darwin' });
  assert.equal(mac.enabled, true, 'macOS 仍要能检测到新版本');
  assert.equal(mac.autoInstall, false, '未签名包自动安装会被系统拒，只能引导');
  assert.equal(mac.reason, 'mac-guide');

  const linux = decideUpdatePolicy({ platform: 'linux' });
  assert.equal(linux.enabled, true);
  assert.equal(linux.autoInstall, false, 'AppImage/deb 无统一自更新协议');
  assert.equal(linux.reason, 'linux-guide');
});

test('更新策略：legacy 彻底禁用（含 Windows）', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const p = decideUpdatePolicy({ platform, channel: 'legacy' });
    assert.equal(p.enabled, false, `${platform} 上的 legacy 绝不能检查更新`);
    assert.equal(p.autoInstall, false);
    assert.equal(p.reason, 'legacy');
  }
});

test('更新策略：开发模式（未打包）不检查', () => {
  const p = decideUpdatePolicy({ platform: 'win32', packaged: false });
  assert.equal(p.enabled, false, 'pnpm electron 调试时不该弹更新框');
  assert.equal(p.reason, 'dev');
});

test('更新策略：缺省参数不崩', () => {
  const p = decideUpdatePolicy();
  assert.equal(typeof p.enabled, 'boolean');
  assert.equal(typeof p.reason, 'string');
});

test('引导地址指向 GitHub Releases 最新页', () => {
  assert.match(RELEASE_URL, /^https:\/\/github\.com\/javaeer\/typo-forge\/releases\/latest$/);
});

test('主包配置：publish 指向 GitHub，且不含渠道标记', () => {
  const pkg = require(path.join(root, 'package.json'));
  assert.equal(pkg.build.publish.provider, 'github');
  assert.equal(pkg.build.publish.owner, 'javaeer');
  assert.equal(pkg.build.publish.repo, 'typo-forge');
  assert.notEqual(pkg.typoForgeChannel, 'legacy', '源码 package.json 不该带 legacy 标记');
});

test('Windows 产物名不含空格——否则元数据与资产名对不上导致更新 404', () => {
  const pkg = require(path.join(root, 'package.json'));
  // electron-builder 把 artifactName 里的空格在 latest.yml 写成连字符、GitHub 资产名写成点号，
  // 两边标准化不一致 → 更新器按 url 下载时 404。唯一解法就是产物名本身不含空格。
  for (const key of ['win', 'nsis']) {
    const name = pkg.build[key].artifactName;
    assert.ok(name, `${key} 必须显式指定 artifactName`);
    assert.equal(name.includes(' '), false, `${key} 的 artifactName 不能含空格：${name}`);
  }
  assert.match(pkg.build.nsis.artifactName, /TypoForge-Setup-\$\{version\}/);
});

test('legacy 配置：断源 + 渠道标记双保险', () => {
  const cfg = require(path.join(root, 'electron-builder.legacy.cjs'));
  assert.equal(cfg.publish, null, 'legacy 不该生成更新元数据');
  assert.equal(cfg.extraMetadata.typoForgeChannel, 'legacy', '运行时也要能识别 legacy');
  assert.equal(cfg.electronVersion, '32.3.3', 'legacy 必须钉在支持 10.15 的 Electron 上');
});

test('CI：主包上传包含 latest 元数据，legacy 守卫存在', () => {
  const ci = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf-8');
  assert.match(ci, /release\/latest\*\.yml/, '主包产物要带上 latest.yml 供更新器读取');
  assert.match(ci, /release\/latest\*\.json/);
  assert.match(ci, /校验更新元数据/, '构建时没生成元数据应让 CI 变红');
  assert.match(ci, /验证 legacy 无自动更新/, 'legacy 隔离要有 CI 守卫');
});

test('main.js：更新检查是后台非阻塞且 SMOKE 跳过', () => {
  const main = fs.readFileSync(path.join(root, 'electron/main.js'), 'utf-8');
  assert.match(main, /setupAutoUpdater/, '主进程必须接入更新器');
  assert.match(main, /TYPEFORGE_SMOKE/, 'CI 冒烟不能触发联网更新');
  // E5：更新失败不弹窗、不阻断启动，但写入本地诊断日志（不再是空 catch）
  assert.match(main, /setupAutoUpdater\([^)]*\)[\s\S]{0,80}\.catch\(/, '更新失败必须被 catch，不能阻断启动');
  assert.match(main, /logger: logUpdate/, '更新日志必须落到本地诊断文件');
});
