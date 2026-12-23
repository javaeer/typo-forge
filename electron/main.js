// TypoForge 桌面版主进程（v2.0）
//
// 设计取舍（三条都写在文档里，因为都不显然）：
//
// ① **不重写渲染层**。窗口里 loadURL 到本地 Studio 服务，而不是把排版逻辑搬进
//    renderer 进程。理由：Studio 已经是一个完整的原生产物（零构建、无框架），
//    再维护一套 Electron 专用 UI，等于让"所见即所得"分叉成两份实现。
//
// ② **打包不带浏览器内核**。导出 PNG/PDF 仍由 playwright 完成，缺浏览器时
//    v1.1 的自举逻辑会自己下（进度打在界面上）。代价是首次导出要联网，
//    好处是安装包从 ~300MB 降到几十 MB。这个取舍在 README 里明写。
//
// ③ **工作根落在「文稿/TypoForge」**，不是安装目录（那里通常只读），
//    也不是 userData（用户找不到自己导出的图）。
const { app, BrowserWindow, Menu, dialog, shell, clipboard, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// 打包后 dist/ 在 app.asar 里；asar 内不能写，但读没问题
const { createStudioServer, setStudioRoot, saveSourceFile, isAuthorizedSource, SourceConflictError } = require('../dist/studio');
const { setupAutoUpdater } = require('./updater');

// B4：受控写回通道。只接受用户显式打开过、且已登记在 sourceOrigins 白名单里的真实路径；
// 页面依然拿不到任意写盘能力。冲突检测/备份/原子写与 HTTP /api/source/save 完全同源。
ipcMain.handle('tf:save-file', async (_event, payload) => {
  const { filePath, content, baseHash, force } = payload || {};
  if (typeof filePath !== 'string' || !isAuthorizedSource(filePath)) {
    throw new Error('未授权的源文件路径');
  }
  if (typeof content !== 'string') throw new Error('内容必须是文本');
  try {
    return saveSourceFile(filePath, content, String(baseHash || ''), { force: !!force });
  } catch (e) {
    if (e instanceof SourceConflictError) return { conflict: true, currentHash: e.currentHash, error: e.message };
    throw e;
  }
});

let win = null;
let server = null;

// E5 更新诊断日志：更新检查失败不打扰用户，但要落盘可查。
// 轮转：最多 5 份、每份 64KB，避免长期运行把用户磁盘写满。
const UPDATE_LOG = path.join(app.getPath('userData'), 'update-diagnostics.log');
const UPDATE_LOG_MAX = 64 * 1024;
function logUpdate(line) {
  try {
    const stamp = new Date().toISOString();
    const msg = `[${stamp}] ${line}\n`;
    if (fs.existsSync(UPDATE_LOG) && fs.statSync(UPDATE_LOG).size > UPDATE_LOG_MAX) {
      // 旧 → 新依次后移：.4 丢弃，当前日志变 .1
      for (let i = 4; i >= 1; i--) {
        const src = i === 1 ? UPDATE_LOG : `${UPDATE_LOG}.${i - 1}`;
        if (fs.existsSync(src)) fs.renameSync(src, `${UPDATE_LOG}.${i}`);
      }
    }
    fs.appendFileSync(UPDATE_LOG, msg);
  } catch { /* 静默：日志写失败不影响更新主流程，用户主流程照常 */ }
}
function updateDiagnostics() {
  const pkg = require('../package.json');
  const head = `TypoForge ${pkg.version} · ${process.platform}/${process.arch} · channel=${updateChannel() || 'main'}\n`;
  let body = '';
  try { body = fs.readFileSync(UPDATE_LOG, 'utf-8'); } catch { body = '(暂无更新日志)\n'; }
  return head + body;
}

/** 用户能一眼找到的产物目录 */
function workRoot() {
  const base = app.getPath('documents') || app.getPath('userData');
  const dir = path.join(base, 'TypoForge');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function start() {
  const root = setStudioRoot(workRoot());
  server = createStudioServer();
  // 端口 0 = 让系统分配：桌面版和命令行版同时开着也不会抢端口
  const port = await server.listen(0);
  return `http://127.0.0.1:${port}/`;
}

/** 渠道标记由打包配置注入（legacy.cjs 的 extraMetadata）；源码/主包都没有，即 main */
function updateChannel() {
  try {
    return require('../package.json').typoForgeChannel || 'main';
  } catch {
    return 'main';
  }
}

function createWindow(url) {
  win = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#141414',
    title: 'TypoForge',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      // Studio 是自包含页面（零外部依赖），不需要 node 集成
      nodeIntegration: false,
      contextIsolation: true,
      // 只暴露 getPath(file) 与受控 saveFile()：让「打开 MD」记住真实目录、
      // 且桌面版可显式写回源文件；两者都带白名单校验，页面拿不到 require / fs。
      preload: path.join(__dirname, 'preload.js'),
      spellcheck: false,
    },
  });
  win.loadURL(url);
  // 外链一律走系统浏览器：卡片里的链接点一下就跳走会毁掉编辑现场
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (/^https?:/.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, u) => {
    if (!u.startsWith(url)) { e.preventDefault(); if (/^https?:/.test(u)) shell.openExternal(u); }
  });
  win.on('closed', () => { win = null; });

  // 冒烟模式：CI 里没有显示器也没有人点按钮，只能自己截一张图证明"真的画出来了"。
  // 只在显式设置环境变量时生效，正常使用不受影响。
  if (process.env.TYPEFORGE_SMOKE) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.TYPEFORGE_SMOKE, img.toPNG());
        const title = await win.webContents.executeJavaScript('document.title');
        const cards = await win.webContents.executeJavaScript("document.querySelectorAll('.card').length");
        // 桥必须真的挂上了：只靠静态文件断言防不住 preload 路径写错 / asar 里读不到
        const bridge = await win.webContents.executeJavaScript('typeof window.typoforgeDesktop');
        console.log(`SMOKE_BRIDGE ${bridge}`);
        console.log(`SMOKE_OK title=${title} cards=${cards}`);
      } catch (e) {
        console.error('SMOKE_FAIL', e);
        process.exitCode = 1;
      }
      app.quit();
    });
  }
}

function buildMenu(url) {
  const isMac = process.platform === 'darwin';
  const tpl = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '文件',
      submenu: [
        {
          label: '打开产物目录',
          click: () => shell.openPath(path.join(app.getPath('documents'), 'TypoForge', 'output')),
        },
        {
          label: '打开工作目录',
          click: () => shell.openPath(path.join(app.getPath('documents'), 'TypoForge')),
        },
        { type: 'separator' },
        isMac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新载入' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '本地服务地址',
          click: () => {
            clipboard.writeText(url);
            dialog.showMessageBox({ message: '已复制本地地址', detail: `${url}\n可以粘到浏览器里打开同一个会话（预览、导出都通用）。` });
          },
        },
        {
          label: '复制更新诊断',
          click: () => {
            const text = updateDiagnostics();
            clipboard.writeText(text);
            dialog.showMessageBox({ message: '已复制更新诊断', detail: '包含版本、平台、渠道与本地更新日志，可粘贴给开发者排查更新问题。' });
          },
        },
        {
          label: '关于',
          click: () => {
            const pkg = require('../package.json');
            dialog.showMessageBox({
              message: `TypoForge ${pkg.version}`,
              detail: '确定性图文排版引擎\n零 AI · 纯规则 · 可复现\n\n产物目录：' + path.join(app.getPath('documents'), 'TypoForge', 'output'),
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// 单实例：第二次点图标时把已有窗口拉到前面，而不是再起一个服务
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(async () => {
    let url;
    try {
      url = await start();
    } catch (e) {
      dialog.showErrorBox('启动失败', String(e && e.message ? e.message : e));
      app.quit();
      return;
    }
    buildMenu(url);
    createWindow(url);
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(url); });

    // 后台检查更新：不 await 主流程，失败静默；legacy 包与开发模式内部自判跳过。
    // SMOKE 模式也跳过 —— CI 不该因为联网检查而变慢或产生弹窗。
    if (!process.env.TYPEFORGE_SMOKE) {
      setupAutoUpdater({ app, dialog, shell, channel: updateChannel(), logger: logUpdate }).catch((e) => logUpdate(`更新器启动异常：${e && e.message}`));
    } else {
      console.log('SMOKE_UPDATER skipped');
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (server && server.server) server.server.close();
  });
}
