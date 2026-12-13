// 自动更新：按平台与渠道分流。
//
// 为什么不能一刀切：
//   Windows  —— NSIS 安装器支持静默替换，未签名也能装（SmartScreen 首装拦一次而已），
//               所以可以「下载完提示、退出时自动装」。
//   macOS    —— 未签名的 app 过不了 Squirrel 的代码校验，系统直接拒绝静默替换；
//               自动下载了也装不上，只会留一坨缓存。改成检测到就弹窗引导去 Release 页。
//   Linux    —— AppImage / deb 没有统一的自更新协议，electron-updater 只做检测，
//               同样引导到 Release 页。
//   Legacy   —— 绝对不能自动更新：legacy 外壳是 Electron 32（支持 10.15），
//               主包是 Electron 38（要求 12+）。一旦自动升上去，10.15 客户双击就打不开。
//               这类包从源头禁用，连检测都不做（省得弹窗误导）。
//
// 开发模式（未打包）里 electron-updater 会报 "Application is not packaged"，
// 也直接跳过 —— pnpm electron 调试时不应该弹更新框。

const RELEASE_URL = 'https://github.com/javaeer/typo-forge/releases/latest';

/**
 * 纯函数：决定更新策略。可单测，不依赖 Electron。
 * @param {{platform: string, channel?: string, packaged?: boolean}} env
 * @returns {{enabled: boolean, autoInstall: boolean, reason: string}}
 */
function decideUpdatePolicy(env) {
  const { platform, channel, packaged = true } = env || {};
  if (!packaged) return { enabled: false, autoInstall: false, reason: 'dev' };
  if (channel === 'legacy') return { enabled: false, autoInstall: false, reason: 'legacy' };
  if (platform === 'win32') return { enabled: true, autoInstall: true, reason: 'win-auto' };
  if (platform === 'darwin') return { enabled: true, autoInstall: false, reason: 'mac-guide' };
  return { enabled: true, autoInstall: false, reason: 'linux-guide' };
}

/**
 * 安装自动更新。任何失败都静默 —— 更新是锦上添花，不能挡住启动。
 * @param {object} deps 依赖注入，便于测试；生产传 Electron 的 app/dialog/shell
 */
async function setupAutoUpdater(deps) {
  const {
    app, dialog, shell,
    platform = process.platform,
    channel,
    packaged = app && app.isPackaged,
    logger = () => {},
  } = deps || {};

  const policy = decideUpdatePolicy({ platform, channel, packaged });
  logger(`[updater] 平台=${platform} 渠道=${channel || 'main'} 策略=${policy.reason}`);
  if (!policy.enabled) return policy;

  let autoUpdater;
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch (e) {
    logger(`[updater] 更新器不可用，跳过：${e && e.message}`);
    return { ...policy, enabled: false, reason: 'no-module' };
  }

  autoUpdater.autoDownload = policy.autoInstall;
  autoUpdater.autoInstallOnAppQuit = policy.autoInstall;
  autoUpdater.allowDowngrade = false;
  // 未签名包别让更新器自己去校验签名，否则 macOS 上 check 阶段就报错
  autoUpdater.disableWebInstaller = true;

  autoUpdater.on('checking-for-update', () => logger('[updater] 检查更新中'));
  autoUpdater.on('update-not-available', () => logger('[updater] 已是最新'));
  autoUpdater.on('error', (err) => logger(`[updater] 检查失败（忽略）：${err && err.message}`));

  if (policy.autoInstall) {
    // Windows：下载完成后问一次，用户点「现在重启」才装；点「稍后」则退出时再装
    autoUpdater.on('update-downloaded', async (info) => {
      try {
        const r = await dialog.showMessageBox({
          type: 'info',
          title: '更新已就绪',
          message: `TypoForge ${info.version} 已下载完成`,
          detail: '重启应用即可完成安装。',
          buttons: ['现在重启', '稍后'],
          defaultId: 0,
          cancelId: 1,
        });
        if (r.response === 0) autoUpdater.quitAndInstall(false, true);
      } catch (e) {
        logger(`[updater] 提示更新失败：${e && e.message}`);
      }
    });
  } else {
    // macOS / Linux：只检测，发现新版本就引导去 Release 页手动装
    autoUpdater.on('update-available', async (info) => {
      try {
        const r = await dialog.showMessageBox({
          type: 'info',
          title: '发现新版本',
          message: `TypoForge ${info.version} 已发布`,
          detail: policy.reason === 'mac-guide'
            ? '当前包未签名，无法自动安装。将打开下载页，请手动覆盖安装。'
            : '当前平台不支持自动安装。将打开下载页，请手动下载覆盖。',
          buttons: ['前往下载', '稍后'],
          defaultId: 0,
          cancelId: 1,
        });
        if (r.response === 0) shell.openExternal(RELEASE_URL);
      } catch (e) {
        logger(`[updater] 提示更新失败：${e && e.message}`);
      }
    });
  }

  // 启动即后台检查一次；失败静默，绝不 await 阻塞启动
  try {
    const result = await autoUpdater.checkForUpdates();
    logger(`[updater] 检查返回：${result ? result.updateInfo && result.updateInfo.version : 'null'}`);
  } catch (e) {
    logger(`[updater] 检查异常（忽略）：${e && e.message}`);
  }
  return policy;
}

module.exports = { decideUpdatePolicy, setupAutoUpdater, RELEASE_URL };
