const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pcstream", {
  listScreens: () => ipcRenderer.invoke("pcstream:list-screens"),
  openExternal: url => ipcRenderer.invoke("pcstream:open-external", url)
});
