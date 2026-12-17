const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nearShareDesktop", {
  windows: process.platform === "win32",
  preferences: (options) => ipcRenderer.invoke("nearshare:preferences",options),
  chrome: (dark) => ipcRenderer.invoke("nearshare:chrome", dark),
  info: () => ipcRenderer.invoke("nearshare:role-info"),
  onRoleChange: (callback) => {
    const listener = (_event, info) => callback(info);
    ipcRenderer.on("nearshare:role-changed", listener);
    return () => ipcRenderer.removeListener("nearshare:role-changed", listener);
  },
  startHost: () => ipcRenderer.invoke("nearshare:start-host"),
  stopHost: () => ipcRenderer.invoke("nearshare:stop-host"),
  rememberJoin: () => ipcRenderer.invoke("nearshare:remember-join"),
  deviceId: () => ipcRenderer.invoke("nearshare:device-id"),
  discover: () => ipcRenderer.invoke("nearshare:discover"),
  inbox: (options) => ipcRenderer.invoke("nearshare:inbox", options),
  storage: (operation, ask) => ipcRenderer.invoke("nearshare:storage", operation, ask),
  fixFirewall: () => ipcRenderer.invoke("nearshare:firewall"),
  shareInvite: (link) => ipcRenderer.invoke("nearshare:share-invite", link),
  revealInbox: (uploadId, relativePath) => ipcRenderer.invoke("nearshare:reveal-inbox", uploadId, relativePath),
  locateFile: (fields) => ipcRenderer.invoke("nearshare:locate-file", fields),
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
