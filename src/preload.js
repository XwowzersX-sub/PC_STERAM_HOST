const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pcstream", {
  listScreens: () => ipcRenderer.invoke("pcstream:list-screens"),
  getStableRoomId: () => ipcRenderer.invoke("pcstream:get-stable-room-id"),
  openExternal: url => ipcRenderer.invoke("pcstream:open-external", url),
  setInputEnabled: enabled => ipcRenderer.send("pcstream:set-input-enabled", enabled === true),
  sendInput: input => ipcRenderer.send("pcstream:send-input", input),
  releaseInputs: () => ipcRenderer.send("pcstream:release-inputs")
});
