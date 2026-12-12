const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nearShareDesktop", {
  info: () => ipcRenderer.invoke("nearshare:role-info"),
  startHost: () => ipcRenderer.invoke("nearshare:start-host"),
  stopHost: () => ipcRenderer.invoke("nearshare:stop-host"),
  rememberJoin: () => ipcRenderer.invoke("nearshare:remember-join"),
  discover: () => ipcRenderer.invoke("nearshare:discover"),
  revealInbox: (uploadId, relativePath) => ipcRenderer.invoke("nearshare:reveal-inbox", uploadId, relativePath),
});
contextBridge.exposeInMainWorld("nearShareHistory", {
  read: () => ipcRenderer.invoke("nearshare:history-read"),
  update: (change) => ipcRenderer.invoke("nearshare:history-update", change),
});

contextBridge.exposeInMainWorld("nearShareVault", {
  read: () => ipcRenderer.invoke("nearshare:vault-read"),
  write: (value) => ipcRenderer.invoke("nearshare:vault-write", value),
  download: (url) => ipcRenderer.invoke("nearshare:download", url),
  beginPrivateDownload: (name) => ipcRenderer.invoke("nearshare:private-download-start", name),
  writePrivateDownload: (id, bytes) => ipcRenderer.invoke("nearshare:private-download-write", id, bytes),
  finishPrivateDownload: (id, complete) => ipcRenderer.invoke("nearshare:private-download-finish", id, complete),
});
