const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pcstream", {
  listScreens: () => ipcRenderer.invoke("pcstream:list-screens"),
  openExternal: url => ipcRenderer.invoke("pcstream:open-external", url),
  setInputEnabled: enabled => ipcRenderer.send("pcstream:set-input-enabled", enabled === true),
  sendInput: input => ipcRenderer.send("pcstream:send-input", input)
});
