import { app, BrowserWindow, Tray, Menu, dialog, nativeImage, utilityProcess, ipcMain, safeStorage, shell } from "electron";
import updater from "electron-updater";
import { mkdir, open, readFile, readdir, writeFile, rename, rm, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { discoverHosts } from "./discovery.mjs";
import { registerInbox } from "./inbox.mjs";
import { registerStorage } from "./storage.mjs";
import { openHistory } from "./history.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bundle = app.isPackaged ? join(process.resourcesPath, "ui") : join(root, "packages/ui/out");
const icon = app.isPackaged ? join(process.resourcesPath, "icon.png") : join(root, "packages/ui/public/icon-192.png");
const settings = join(app.getPath("userData"), "settings.json");
let host;
let joinServer;
let window;
let tray;
let quitting = false;
let historyDatabase;

const windowsChrome = process.platform === "win32" ? {
  titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#64748b", height: 48 },
  backgroundMaterial: "mica", minWidth: 840, minHeight: 560, autoHideMenuBar: true,
} : {};

async function start() {
  if (process.platform === "win32") Menu.setApplicationMenu(null);
  await mkdir(dirname(settings), { recursive: true });
  let config = {};
  try {
    config = JSON.parse(await readFile(settings, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!process.argv.includes("--host")) {
    await startClient(config);
    return;
  }
  const defaultFolder = app.isPackaged ? join(app.getPath("documents"), "NearShare", "shared-inbox") : join(root, "shared-inbox");
  const inbox = resolve(process.env.NEARSHARE_INBOX || config.inbox || defaultFolder);
  host = utilityProcess.fork(fileURLToPath(import.meta.resolve("@nearshare/host")), [], {
    env: { ...process.env, ...(app.isPackaged ? { NODE_ENV: "production" } : {}), PORT: process.env.NEARSHARE_PORT || process.env.PORT || "", NEARSHARE_UI_DIR: bundle, NEARSHARE_INBOX: inbox },
    serviceName: "NearShare host",
  });

  const { port, adminToken } = await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("Host startup timed out.")), 20_000);
    host.once("message", (message) => {
      clearTimeout(deadline);
      if (message?.type === "nearshare-ready" && Number.isInteger(message.port)) resolve(message);
      else reject(new Error("Host failed to start."));
    });
    host.once("exit", (code) => {
      clearTimeout(deadline);
      reject(new Error(`Host exited (${code}). Check the host startup logs.`));
      if (window && !quitting) {
        dialog.showErrorBox("NearShare host stopped", "Restart NearShare to reconnect.");
      }
    });
  });
  const origin = new URL(`http://127.0.0.1:${port}`).origin;
  registerHistory(origin);
  const previousInboxes = Array.isArray(config.previousInboxes) ? config.previousInboxes.filter((item) => typeof item === "string") : [];
  const storage = registerStorage({
    origin, requireLocalWindow, getWindow: () => window, defaultFolder, activeHostFolder: inbox,
    configuredHostFolder: () => resolve(process.env.NEARSHARE_INBOX || config.inbox || defaultFolder),
    hostLocked: Boolean(process.env.NEARSHARE_INBOX),
    saveHostFolder: async (folder) => {
      const temporary = settings + "." + randomUUID() + ".tmp";
      try {
        const previous = [...new Set([...previousInboxes, inbox])];
        await writeFile(temporary, JSON.stringify({ ...config, inbox: folder, previousInboxes: previous }), { flag: "wx", flush: true });
        await rename(temporary, settings);
        config.previousInboxes = previous;
      } finally { await rm(temporary, { force: true }); }
      config.inbox = folder;
    },
    hostBusy: async () => {
      const response = await fetch(origin + "/api/admin/state", {
        headers: { Authorization: `Bearer ${adminToken}` }, signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error("Could not check for incoming transfers.");
      const state = await response.json();
      return state.storageBusy || state.transfers.some(({ updatedAt }) => Date.now() - Date.parse(updatedAt) < 45_000);
    },
    restartHost: () => switchRole(config, "host"),
  });
  registerInbox({origin,requireLocalWindow,storage,adminToken});
  ipcMain.handle("nearshare:role-info", (event) => {
    requireLocalWindow(event, origin);
    return { hosting: true, lastRole: "host" };
  });
  ipcMain.handle("nearshare:stop-host", (event) => {
    requireLocalWindow(event, origin);
    return switchRole(config, "choose");
  });
  ipcMain.handle("nearshare:reveal-inbox", async (event, uploadId, relativePath) => {
    requireLocalWindow(event, origin);
    if (typeof uploadId !== "string" || typeof relativePath !== "string") throw new Error("Invalid inbox file.");
    if (await revealLocatedFile(uploadId, relativePath)) return;
    const response = await fetch(origin + "/api/history", {
      headers: { Authorization: `Bearer ${adminToken}` }, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const { uploads } = await response.json();
      const upload = uploads.find((item) => item.uploadId === uploadId);
      if (upload?.files.some((file) => file.relativePath === relativePath) &&
          await revealUnder(inbox, upload.folder, relativePath)) return;
    }
    for (const directory of previousInboxes.filter((value) => value !== inbox)) {
      const folders = await readdir(directory, { withFileTypes: true }).catch(() => []);
      for (const folder of folders.filter((entry) => entry.isDirectory())) {
        const metadata = await readFile(join(directory, folder.name, ".session.json"), "utf8")
          .then(JSON.parse).catch(() => null);
        if (metadata?.uploadId === uploadId && metadata.status === "completed" &&
            metadata.files?.some((file) => file.relativePath === relativePath) &&
            await revealUnder(directory, folder.name, relativePath)) return;
      }
    }
    throw Error("The saved file is missing. Reconnect the drive or use Locate file.");
  });
  registerLocateFile(origin);

  window = new BrowserWindow({ ...windowsChrome, width: 1280, height: 820, icon, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false,
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)) },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  await window.loadURL(`${origin}/host#admin=${encodeURIComponent(adminToken)}`);
  if (!process.argv.includes("--hidden")) window.show();

  const show = () => { window.show(); window.focus(); };
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }));
  tray.setToolTip("NearShare");
  tray.on("double-click", show);

  if (process.platform === "win32") ipcMain.handle("nearshare:firewall", event => {
    requireLocalWindow(event, origin);
    return offerFirewallFix(window, origin, adminToken, port);
  });
  const linux = process.platform === "linux";
  const autostart = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "autostart/nearshare.desktop");
  const login = () => linux ? Boolean(config.login) : app.getLoginItemSettings().openAtLogin;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open NearShare", click: show },
    { label: "Stop hosting…", click: async () => {
      const { response } = await dialog.showMessageBox(window, { type: "question",
        message: "Stop hosting and disconnect all devices?", buttons: ["Keep hosting", "Stop hosting"], cancelId: 0 });
      if (response === 1) await switchRole(config, "choose");
    } },
    { label: "Fix LAN connection…", visible: process.platform === "win32", click: () => offerFirewallFix(window, origin, adminToken, port) },
    { label: "Choose inbox folder…", enabled: !process.env.NEARSHARE_INBOX, click: async () => {
      try {
        const info = await storage.choose();
        if (info.nextPath !== info.path) await dialog.showMessageBox(window, {
          message: "The new inbox will be used after NearShare restarts.",
          detail: "Existing files and unfinished transfers stay in their original inbox.",
        });
      } catch (error) { dialog.showErrorBox("NearShare storage", error.message); }
    }},
    { label: "Start on login", type: "checkbox", visible: app.isPackaged, checked: login(), click: async (item) => {
      if (!linux) {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--host", "--hidden"] });
        return;
      }
      if (item.checked) {
        await mkdir(dirname(autostart), { recursive: true });
        const executable = process.env.APPIMAGE || process.execPath;
        const quoted = executable.replace(/[\\`"$]/g, "\\$&").replaceAll("%", "%%");
        await writeFile(autostart, `[Desktop Entry]\nType=Application\nName=NearShare\nExec="${quoted}" --host --hidden\n`);
      } else {
        await rm(autostart, { force: true });
      }
      config.login = item.checked;
      await writeFile(settings, JSON.stringify(config));
    }},
    { label: "Quit", click: () => app.quit() },
  ]));

  if (app.isPackaged && process.env.NEARSHARE_UPDATE_URL) {
    const feed = new URL(process.env.NEARSHARE_UPDATE_URL);
    if (feed.protocol !== "https:") throw new Error("The update feed requires HTTPS.");
    updater.autoUpdater.setFeedURL({ provider: "generic", url: feed.href });
    updater.autoUpdater.checkForUpdatesAndNotify().catch(console.error);
  }
}

async function switchRole(config, mode) {
  await writeFile(settings, JSON.stringify({ ...config, mode: mode === "choose" ? "host" : mode }));
  const args = process.argv.slice(app.isPackaged ? 1 : 2).filter((arg) => !["--host", "--join", "--hidden"].includes(arg));
  if (mode === "host") args.push("--host");
  app.relaunch({ args });
  app.quit();
}

function requireLocalWindow(event, origin) {
  if (!event.senderFrame || event.senderFrame.parent || event.sender !== window?.webContents || new URL(event.senderFrame.url).origin !== origin) {
    throw new Error("NearShare can change roles only from its own window.");
  }
}

async function revealUnder(root, folder, name) {
  try {
    const directory = await realpath(root);
    const base = await realpath(resolve(directory, folder));
    if (!base.startsWith(directory + sep)) return false;
    const file = await realpath(resolve(base, name));
    if (!file.startsWith(base + sep) || !(await stat(file)).isFile()) return false;
    shell.showItemInFolder(file);
    return true;
  } catch { return false; }
}

function locatedRecord(id, name) {
  if (!/^[a-f\d-]{36}$/i.test(id) || typeof name !== "string" || !name || name.length > 2000) throw Error("Invalid transfer file.");
  return join(app.getPath("userData"), "located-files",
    createHash("sha256").update(JSON.stringify([id, name])).digest("hex") + ".json");
}

async function revealLocatedFile(id, name) {
  const entry = await readFile(locatedRecord(id, name), "utf8").then(JSON.parse).catch(() => null);
  const entryInfo = entry ? await stat(entry.path).catch(() => null) : null;
  if (!entryInfo?.isFile() || entryInfo.size !== entry.bytes || entryInfo.mtimeMs !== entry.modified) return false;
  shell.showItemInFolder(entry.path);
  return true;
}

function registerLocateFile(origin) {
  ipcMain.handle("nearshare:locate-file", async (event, fields) => {
    requireLocalWindow(event, origin);
    const { id, name, bytes, sha256 } = fields;
    const record = locatedRecord(id, name);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || (sha256 && !/^[a-f\d]{64}$/.test(sha256))) throw Error("Invalid transfer file.");
    const selected = await dialog.showOpenDialog(window, { title: "Locate the received file", properties: ["openFile"] });
    if (selected.canceled) return;
    const path = await realpath(selected.filePaths[0]);
    const info = await stat(path);
    if (!info.isFile() || info.size !== bytes) throw Error("That file does not match the recorded size.");
    if (sha256) {
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(path)) digest.update(chunk);
      if (digest.digest("hex") !== sha256) throw Error("That file does not match the recorded checksum.");
    }
    await mkdir(dirname(record), { recursive: true });
    await writeFile(record, JSON.stringify({ path, bytes, modified: info.mtimeMs }), { mode: 0o600, flush: true });
    shell.showItemInFolder(path);
  });
}

async function waitForWindowsVaultKey(ciphertext) {
  if (process.platform !== "win32" || ciphertext.toString("ascii", 0, 3) !== "v10") return;
  // Chromium can return ciphertext before its new DPAPI-wrapped key reaches disk.
  // Electron issue #55978 tracks the deferred write of Local State on Windows.
  const localState = join(app.getPath("userData"), "Local State");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const data = JSON.parse(await readFile(localState, "utf8"));
      if (typeof data.os_crypt?.encrypted_key === "string" && data.os_crypt.encrypted_key) return;
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    await delay(125);
  }
  throw new Error("Windows did not finish initializing secure session storage.");
}

function registerHistory(origin) {
  // The loopback Join server uses a different port after relaunch. Keep only
  // non-secret display preferences here, independent of the per-origin vault.
  const preferencePath = join(app.getPath("userData"), "appearance.json");
  const keys = ["ns-inbox-prefs","ns-theme","ns-accent","ns-contrast","ns-direct","ns-style","ns-effects"];
  let saving = Promise.resolve();
  ipcMain.handle("nearshare:preferences",async(event,changes)=>{
    requireLocalWindow(event,origin);
    const commit=saving.catch(()=>{}).then(async()=>{
      const values=JSON.parse(await readFile(preferencePath,"utf8").catch(()=>"{}"));
      if(changes){
        for(const key of keys){
          if(typeof changes[key]==="string"&&changes[key].length<2048)values[key]=changes[key];
        }
        await writeFile(preferencePath+".tmp",JSON.stringify(values));
        await rename(preferencePath+".tmp",preferencePath);
      }
      return values;
    });
    saving=commit;
    return commit;
  });
  ipcMain.handle("nearshare:chrome", (event, dark) => {
    requireLocalWindow(event, origin);
    if (process.platform === "win32") window.setTitleBarOverlay({
      color: "#00000000", symbolColor: dark === true ? "#f1f5f9" : "#1e293b", height: 48,
    });
  });
  const store = () => historyDatabase ??= openHistory(join(app.getPath("userData"), "transfer-history.sqlite"));
  ipcMain.handle("nearshare:history-read", (event) => {
    requireLocalWindow(event, origin);
    return store().read();
  });
  ipcMain.handle("nearshare:history-update", (event, update) => {
    requireLocalWindow(event, origin);
    const validKey = (key) => typeof key === "string" && key.length > 0 && key.length <= 256;
    if (!Array.isArray(update?.puts) || !Array.isArray(update?.deletes) ||
        !update.puts.every((row) => validKey(row?.key) && typeof row.value === "string" && row.value.length <= 2_000_000) ||
        !update.deletes.every(validKey)) throw new Error("Invalid history update.");
    store().update(update);
  });
}

async function startClient(config) {
  const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg", ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain" };
  const webRoot = resolve(bundle);
  joinServer = createServer((request, reply) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      if (/^\/host(?:[/.]|$)/.test(pathname) || pathname.startsWith("/api/")) {
        reply.writeHead(404).end();
        return;
      }
      const file = resolve(webRoot, "." + (pathname === "/" || pathname === "/join" ? "/join.html" : pathname));
      if (!file.startsWith(webRoot + sep)) { reply.writeHead(404).end(); return; }
      const stream = createReadStream(file);
      stream.once("error", () => { if (!reply.headersSent) reply.writeHead(404).end(); else reply.destroy(); });
      stream.once("open", () => {
        reply.setHeader("Content-Type", types[extname(file)] || "application/octet-stream");
        stream.pipe(reply);
      });
    } catch { reply.writeHead(400).end(); }
  });
  joinServer.listen(0, "127.0.0.1");
  await once(joinServer, "listening");
  const origin = `http://127.0.0.1:${joinServer.address().port}`;
  registerHistory(origin);
  const storage = registerStorage({
    origin, requireLocalWindow, getWindow: () => window,
    defaultFolder: join(app.getPath("downloads"), "NearShare"),
  });
  registerInbox({origin,requireLocalWindow,storage});
  registerLocateFile(origin);
  ipcMain.handle("nearshare:reveal-inbox", async (event, id, name) => {
    requireLocalWindow(event, origin);
    if (await revealLocatedFile(id, name)) return;
    if (!await revealUnder(await storage.folderFor(id), id, name)) throw Error("The saved file is missing. Reconnect the drive or use Locate file.");
  });
  const vault = join(app.getPath("userData"), "client-session.bin");
  const trusted = (event) => event.sender === window?.webContents && new URL(event.senderFrame.url).origin === origin;
  ipcMain.handle("nearshare:role-info", (event) => {
    requireLocalWindow(event, origin);
    return { hosting: false, lastRole: config.mode };
  });
  ipcMain.handle("nearshare:start-host", async (event) => {
    requireLocalWindow(event, origin);
    await switchRole(config, "host");
  });
  ipcMain.handle("nearshare:remember-join", async (event) => {
    requireLocalWindow(event, origin);
    if (config.mode === "join") return;
    config.mode = "join";
    await writeFile(settings, JSON.stringify(config));
  });
  let discovery;
  ipcMain.handle("nearshare:discover", async (event) => {
    requireLocalWindow(event, origin);
    discovery ??= discoverHosts().finally(() => { discovery = undefined; });
    return discovery;
  });
  let vaultWrite = Promise.resolve();
  const deviceIdFile = join(app.getPath("userData"), "client-device-id");
  let deviceId;
  const validDeviceId = (value) => typeof value === "string" && /^[a-zA-Z0-9._:-]{1,120}$/.test(value);

  async function writeVault(value) {
    if (value === null) { await rm(vault, { force: true }); return; }
    const encrypted = await safeStorage.encryptStringAsync(value);
    await waitForWindowsVaultKey(encrypted);
    const temporary = vault + ".tmp";
    await writeFile(temporary, encrypted, { flush: true });
    await rename(temporary, vault);
  }
  async function readVault() {
    if (!await safeStorage.isAsyncEncryptionAvailable()) return null;
    try {
      await vaultWrite.catch(() => {});
      const data = await safeStorage.decryptStringAsync(await readFile(vault));
      return data.result;
    } catch { return null; }
  }
  function storedDeviceId(saved) {
    deviceId ??= (async () => {
      const current = await readFile(deviceIdFile, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      });
      if (validDeviceId(current)) return current;
      let prior;
      try { prior = JSON.parse(saved ?? await readVault())?.id; } catch {}
      const id = validDeviceId(prior) ? prior : randomUUID();
      await writeFile(deviceIdFile + ".tmp", id, { flush: true });
      await rename(deviceIdFile + ".tmp", deviceIdFile);
      return id;
    })().catch((error) => { deviceId = undefined; throw error; });
    return deviceId;
  }
  ipcMain.handle("nearshare:device-id", (event) => {
    requireLocalWindow(event, origin);
    return storedDeviceId();
  });
  ipcMain.handle("nearshare:vault-read", async (event) => {
    if (!trusted(event)) return null;
    const saved = await readVault();
    // Remember a legacy identity before the renderer can clear an expired token.
    if (saved) await storedDeviceId(saved).catch(() => {});
    return saved;
  });
  ipcMain.handle("nearshare:vault-write", async (event, value) => {
    if (!trusted(event)) return;
    if (value !== null && (typeof value !== "string" || value.length >= 8192 || !await safeStorage.isAsyncEncryptionAvailable())) return;
    const pending = vaultWrite.catch(() => {}).then(() => writeVault(value));
    vaultWrite = pending;
    await pending;
  });
  ipcMain.handle("nearshare:download", (event, input) => {
    if (!trusted(event) || typeof input !== "string") return;
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || !url.pathname.startsWith("/api/download/") || !url.searchParams.has("ticket")) return;
    window.webContents.downloadURL(url.href);
  });
  const privateDownloads = new Map();
  async function finishPrivateDownload(id, complete) {
    const output = privateDownloads.get(id);
    if (!output) return;
    privateDownloads.delete(id);
    try {
      await output.file.close();
      if (complete) await rename(output.partial, output.destination);
    } finally {
      await rm(output.partial, { force: true });
    }
  }
  ipcMain.handle("nearshare:private-download-start", async (event, name) => {
    if (!trusted(event) || typeof name !== "string" || privateDownloads.size >= 4) throw new Error("Cannot start the Private download.");
    const { filePath, canceled } = await dialog.showSaveDialog(window, {
      defaultPath: name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 240) || "NearShare file",
    });
    if (canceled || !filePath) return null;
    const id = randomUUID();
    const partial = join(dirname(filePath), `.nearshare-${id}.partial`);
    const file = await open(partial, "wx", 0o600);
    privateDownloads.set(id, { file, partial, destination: filePath });
    return id;
  });
  ipcMain.handle("nearshare:private-download-write", async (event, id, bytes) => {
    const output = privateDownloads.get(id);
    if (!trusted(event) || !output || !(bytes instanceof Uint8Array) || bytes.byteLength > 8 * 1024 ** 2) {
      throw new Error("Cannot write the Private download.");
    }
    await output.file.writeFile(bytes);
  });
  ipcMain.handle("nearshare:private-download-finish", async (event, id, complete) => {
    if (trusted(event)) await finishPrivateDownload(id, complete === true);
  });
  window = new BrowserWindow({ ...windowsChrome, width: 1140, height: 760, icon, show: !process.argv.includes("--hidden"),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)) },
  });
  const clientWindow = window;
  const session = clientWindow.webContents.session;
  session.setPermissionCheckHandler((_contents, permission) =>
    permission !== "media" && permission !== "display-capture");
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === "display-capture") return callback(false);
    if (permission !== "media") return callback(true);
    if (contents !== clientWindow.webContents || !details.isMainFrame ||
        details.mediaTypes?.length !== 1 || details.mediaTypes[0] !== "video" ||
        !URL.canParse(details.requestingUrl) ||
        new URL(details.requestingUrl).origin !== origin) return callback(false);
    void dialog.showMessageBox(clientWindow, {
      type: "question",
      message: "Use the camera to scan a NearShare QR code?",
      detail: "NearShare turns off the camera when a code is read or you close the preview.",
      buttons: ["Cancel", "Use camera"],
      defaultId: 1,
      cancelId: 0,
    }).then(({ response }) => callback(response === 1), () => callback(false));
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  window.on("closed", () => {
    void Promise.allSettled([...privateDownloads.keys()].map((id) => finishPrivateDownload(id, false))).finally(() => app.quit());
  });
  await window.loadURL(`${origin}/join`);
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }));
  tray.setToolTip("NearShare client");
  tray.on("double-click", () => { window.show(); window.focus(); });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open NearShare", click: () => { window.show(); window.focus(); } },
    { label: "Quit", click: () => app.quit() },
  ]));
}

async function offerFirewallFix(window, origin, adminToken, port) {
  let isPublic = false;
  try {
    const response = await fetch(origin + "/api/diagnostics", {
      headers: { Authorization: "Bearer " + adminToken }, signal: AbortSignal.timeout(4000),
    });
    isPublic = (await response.json()).networkProfiles.some(({profile}) => profile === "Public");
  } catch {}
  const {response} = await dialog.showMessageBox(window,{
    type: isPublic ? "warning" : "question",
    message: isPublic ? "Windows reports a Public network." : "Allow NearShare on your local network?",
    detail: "NearShare proposes two inbound rules for NearShare.exe: TCP " + port +
      " for transfers and UDP 8788 for discovery. Each rule applies only to the local subnet on Private and Domain networks. On a trusted network, you can review your profile in Windows Settings.",
    buttons: ["Cancel","Allow local devices","Open network settings"], cancelId:0,defaultId:0,
  });
  if(response===2){await shell.openExternal("ms-settings:network-status");return false;}
  if(response!==1)return false;
  const helper=app.isPackaged ? join(process.resourcesPath,"firewall","Install-NearShareFirewall.ps1") :
    fileURLToPath(new URL("./build/Install-NearShareFirewall.ps1",import.meta.url));
  const ps=join(process.env.SystemRoot||"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
  const literal = value => "'" + value.replaceAll("'","''") + "'";
  const quotedPath = value => '"' + value + '"';
  const args = "-NoProfile -File "+quotedPath(helper)+" -Program "+quotedPath(process.execPath)+" -TcpPort "+port;
  const script = "$ErrorActionPreference = 'Stop'; $process = Start-Process -FilePath "+
    literal(ps)+" -Verb RunAs -ArgumentList "+literal(args)+" -PassThru -Wait; exit $process.ExitCode";
  try{
    await new Promise((resolve,reject)=>execFile(ps,["-NoProfile","-Command",script],error=>error?reject(error):resolve()));
    await dialog.showMessageBox(window,{message:"NearShare can accept local connections on supported Windows network profiles."});
    return true;
  }catch{
    await dialog.showMessageBox(window,{type:"warning",message:"Could not apply the firewall rules.",
      detail:"Check the administrator prompt and your organization's PowerShell script policy. The installer can also create rules for the default port."});
    return false;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { window?.show(); window?.focus(); });
  app.on("activate", () => window?.show());
  app.on("before-quit", () => { quitting = true; host?.kill(); joinServer?.close(); historyDatabase?.close(); historyDatabase = undefined; });
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox("NearShare could not start", error.message);
    app.quit();
  });
}
