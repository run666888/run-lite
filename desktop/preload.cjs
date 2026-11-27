const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  minimize: () => ipcRenderer.send("win:minimize"),
  toggle: () => ipcRenderer.send("win:toggle"),
  close: () => ipcRenderer.send("win:close"),
  setZoom: (factor) => ipcRenderer.send("win:zoom", factor),
  beginTitleDrag: () => ipcRenderer.send("win:drag-start"),
  titleDragMove: () => ipcRenderer.send("win:drag-move"),
  endTitleDrag: () => ipcRenderer.send("win:drag-end"),
  onWindowState: (callback) => ipcRenderer.on("win:state", (_event, state) => callback(state)),
  setBusy: (value) => ipcRenderer.send("win:busy", Boolean(value)),
  onNotice: (callback) => ipcRenderer.on("win:notice", (_event, notice) => callback(notice)),
});
