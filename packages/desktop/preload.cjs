const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nearShareVault", {
  read: () => ipcRenderer.invoke("nearshare:vault-read"),
  write: (value) => ipcRenderer.invoke("nearshare:vault-write", value),
  download: (url) => ipcRenderer.invoke("nearshare:download", url),
  beginPrivateDownload: (name) => ipcRenderer.invoke("nearshare:private-download-start", name),
  writePrivateDownload: (id, bytes) => ipcRenderer.invoke("nearshare:private-download-write", id, bytes),
  finishPrivateDownload: (id, complete) => ipcRenderer.invoke("nearshare:private-download-finish", id, complete),
});
