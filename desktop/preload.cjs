const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  minimize: () => ipcRenderer.send("win:minimize"),
  toggle: () => ipcRenderer.send("win:toggle"),
  close: () => ipcRenderer.send("win:close"),
  setZoom: (factor) => ipcRenderer.send("win:zoom", factor),
  zoomBase: Number(process.env.ARCA_ZOOM) || 1,
  beginTitleDrag: () => ipcRenderer.send("win:drag-start"),
  titleDragMove: () => ipcRenderer.send("win:drag-move"),
  endTitleDrag: () => ipcRenderer.send("win:drag-end"),
  onWindowState: (callback) => ipcRenderer.on("win:state", (_event, state) => callback(state)),
  setBusy: (value) => ipcRenderer.send("win:busy", Boolean(value)),
  onNotice: (callback) => ipcRenderer.on("win:notice", (_event, notice) => callback(notice)),
});

// 一键更新：状态订阅 + 检查/安装。渲染层只管显示，下载和安装都在主进程做。
contextBridge.exposeInMainWorld("updates", {
  state: () => ipcRenderer.invoke("update:state"),
  check: () => ipcRenderer.invoke("update:check"),
  install: () => ipcRenderer.invoke("update:install"),
  onState: (callback) => ipcRenderer.on("update:state", (_event, state) => callback(state)),
});
