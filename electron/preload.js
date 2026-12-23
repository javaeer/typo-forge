// 桌面版专用桥：把「用户选的那个文件在磁盘上的真实路径」安全带进 Studio 页面。
//
// 为什么非得有这一层：
//   浏览器里 File.path 早已废弃，前端只能拿到 file.name —— 目录信息在文件选择器
//   那一关就丢了。于是「打开 MD → 自动加载同目录图片」在纯浏览器里根本做不到。
//   Electron 提供了 webUtils.getPathForFile(file)（32+），但 contextIsolation:true
//   的页面不能直接 require('electron')，只能由 preload 经 contextBridge 暴露一个
//   最小的只读方法 —— 不给页面任何 Node 能力。
//
// 浏览器里 window.typoforgeDesktop 不存在，前端会自动走原来的降级路径，不会报错。
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('typoforgeDesktop', {
  /** 取真实磁盘路径；非桌面版 / 老版本取不到时返回 undefined */
  getPath(file) {
    try {
      return webUtils.getPathForFile(file) || undefined;
    } catch {
      return undefined;
    }
  },
  /** 受控写回源文件：main 进程校验路径白名单、冲突检测、备份与原子写；不做任意路径写盘 */
  saveFile(filePath, content, baseHash, force) {
    return ipcRenderer.invoke('tf:save-file', { filePath, content, baseHash, force });
  },
});
