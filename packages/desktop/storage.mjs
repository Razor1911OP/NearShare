import { app, dialog, ipcMain, shell } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, realpath, rename, stat, statfs, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const transferId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
let drives;

function driveDetails(path) {
  if (process.platform !== "win32" || path.startsWith("\\\\")) return Promise.resolve();
  drives ??= run("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,FileSystem,DriveType | ConvertTo-Json -Compress",
  ], { windowsHide: true, timeout: 4500 }).then(({ stdout }) => {
    const data = JSON.parse(stdout);
    return new Map([data].flat().filter(Boolean).map((row) => [row.DeviceID.toUpperCase(), row]));
  }).catch(() => new Map());
  return drives.then((rows) => rows.get(parse(path).root.slice(0, 2).toUpperCase()));
}

async function inspectFolder(path) {
  const [volume, space] = await Promise.all([driveDetails(path), statfs(path)]);
  const warnings = [];
  if (/(?:^|[\\/])(?:OneDrive[^\\/]*|Dropbox[^\\/]*|Google Drive|iCloudDrive)(?:[\\/]|$)/i.test(path)) {
    warnings.push("A sync app may be watching this folder. Choose a local folder to avoid conflicts while files are arriving.");
  }
  if (path.startsWith("\\\\") || volume?.DriveType === 4) warnings.push("Network drives may be slower and can disconnect mid-transfer.");
  if (volume?.DriveType === 2 || /^exfat$/i.test(volume?.FileSystem ?? "")) warnings.push("Keep removable drives connected until transfers finish.");
  const fat32 = /^fat32$/i.test(volume?.FileSystem ?? "");
  if (fat32) warnings.push("FAT32 cannot store individual files of 4 GiB or more.");
  if (process.platform === "win32" && path.length >= 200) warnings.push("Long folder paths leave less room for nested file names.");
  return { path, free: space.bavail * space.bsize, total: space.blocks * space.bsize, fileSystem: volume?.FileSystem, fat32, warnings };
}

async function validate(folder) {
  const path = await realpath(folder).catch(() => { throw Error("That folder is unavailable. Connect the drive or choose another folder."); });
  if (!(await stat(path)).isDirectory()) throw Error("Choose a folder.");
  const lower = path.toLowerCase();
  const reserved = [app.getPath("userData"), process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData];
  if (lower === parse(path).root.toLowerCase() ||
      reserved.filter(Boolean).some((root) => lower === root.toLowerCase() || lower.startsWith(root.toLowerCase() + sep))) {
    throw Error("Choose a regular folder for your files. System and drive-root folders cannot be used.");
  }
  const probe = join(path, ".nearshare-write-test-" + randomUUID());
  const handle = await open(probe, "wx", 0o600).catch(() => { throw Error("NearShare cannot write to that folder."); });
  try { await handle.writeFile("NearShare"); }
  finally {
    await handle.close();
    await unlink(probe);
  }
  const info = await inspectFolder(path);
  if (info.total > 0 && info.free < 1024 * 1024) throw Error("Free some space on this drive or choose another folder.");
  return info;
}

async function updateJson(file, value) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
    await rename(temp, file);
  } finally { await unlink(temp).catch(() => {}); }
}

export function registerStorage({ origin, requireLocalWindow, getWindow, activeHostFolder, defaultFolder, configuredHostFolder,
  hostLocked, saveHostFolder, hostBusy, restartHost }) {
  const host = Boolean(activeHostFolder);
  const data = app.getPath("userData");
  const preferencesFile = join(data, "receive-storage.json");
  const locations = join(data, "receive-locations");
  const bindings = new Map();
  let changeInProgress = false;
  let options = {};
  const ready = readFile(preferencesFile, "utf8").then((raw) => { options = JSON.parse(raw); },
    (error) => { if (error.code !== "ENOENT") throw error; });
  const getFolder = () => host ? activeHostFolder : options.folder || defaultFolder;
  const description = () => host ? "Host inbox" : "Received files";

  async function read() {
    const path = getFolder();
    if (path === defaultFolder) await mkdir(path, { recursive: true }).catch(() => {});
    const disk = await inspectFolder(path).catch(() => ({ path, warnings: ["This folder is unavailable. Reconnect the drive or choose another folder."] }));
    return {
      ...disk, label: description(), canChange: !hostLocked,
      ask: Boolean(options.ask), canAsk: !host,
      busy: changeInProgress || bindings.size > 0,
      nextPath: host ? configuredHostFolder() : undefined,
      host,
    };
  }

  async function pickFolder(current, label) {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: label, properties: ["openDirectory", "createDirectory"], defaultPath: current,
    });
    return result.canceled ? undefined : result.filePaths[0];
  }

  async function warn(info) {
    if (!info.warnings.length) return true;
    const { response } = await dialog.showMessageBox(getWindow(), {
      type: "warning", message: "Check this inbox location",
      detail: info.warnings.join("\n\n"), buttons: ["Choose another folder", "Use this folder"], defaultId: 0, cancelId: 0,
    });
    return response === 1;
  }

  async function configuration(op, ask) {
    await ready;
    if (op === "status") return read();
    if (op === "open") {
      const error = await shell.openPath(getFolder());
      if (error) throw Error("The inbox folder is unavailable.");
      return read();
    }
    if (hostLocked) throw Error("This test host is using a folder set by its launcher.");
    if (changeInProgress || bindings.size) throw Error("Wait for active transfers to finish before changing storage.");
    changeInProgress = true;
    try {
      if (host && await hostBusy()) throw Error("Wait for active transfers to finish before changing storage.");
      if (op === "restart" && host) {
        await restartHost();
        return read();
      }
      if (op === "ask" && !host && typeof ask === "boolean") {
        const next = { ...options, ask };
        await updateJson(preferencesFile, next);
        options = next;
      } else if (op === "change" || op === "reset") {
        if (op === "reset") await mkdir(defaultFolder, { recursive: true });
        const selection = op === "reset" ? defaultFolder : await pickFolder(getFolder(), "Choose your NearShare inbox");
        if (selection) {
          const info = await validate(selection);
          if (await warn(info)) {
            if (bindings.size || (host && await hostBusy())) throw Error("A transfer started. Wait for it to finish and try again.");
            if (host) await saveHostFolder(info.path);
            else {
              const next = { ...options, folder: info.path };
              await updateJson(preferencesFile, next);
              options = next;
            }
          }
        }
      } else throw Error("Unknown storage action.");
    } finally { changeInProgress = false; }
    return read();
  }

  ipcMain.handle("nearshare:storage", (event, op, ask) => {
    requireLocalWindow(event, origin);
    return configuration(op, ask);
  });

  async function saved(id) {
    if (!transferId.test(id)) throw Error("Invalid transfer.");
    const raw = await readFile(join(locations, id + ".json"), "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!raw) return undefined;
    const value = JSON.parse(raw);
    if (typeof value.folder !== "string" || !isAbsolute(value.folder)) throw Error("Invalid inbox location.");
    return value.folder;
  }

  const removingPartials = new Set();
  async function begin(id) {
    await ready;
    if (changeInProgress) throw Error("Inbox settings are changing. Try the transfer again.");
    if (!transferId.test(id) || bindings.has(id) || removingPartials.has(id)) throw Error("This transfer is already using an inbox.");
    const selection = saved(id).then(async (previous) => {
      if (previous) return previous;
      const legacy = await Promise.all([join(defaultFolder, ".partial", id), join(defaultFolder, id)]
        .map((candidate) => stat(candidate).then((entry) => entry.isDirectory(), () => false)));
      let folder = legacy.some(Boolean) ? defaultFolder : getFolder();
      if (folder === defaultFolder) await mkdir(folder, { recursive: true });
      if (options.ask && !legacy.some(Boolean)) {
        const choice = await pickFolder(folder, "Choose where to save this transfer");
        if (!choice) throw Error("No save folder was selected. Save a copy from the host when you are ready.");
        const info = await validate(choice);
        if (!(await warn(info))) throw Error("No save folder was selected.");
        folder = info.path;
      }
      await mkdir(locations, { recursive: true });
      await updateJson(join(locations, id + ".json"), { folder });
      return folder;
    }).catch((error) => { bindings.delete(id); throw error; });
    bindings.set(id, selection);
    return selection;
  }

  return {
    begin,
    isReceiving: (id) => bindings.has(id) || removingPartials.has(id),
    lockPartial(id) {
      if (bindings.has(id) || removingPartials.has(id)) return false;
      removingPartials.add(id);
      return true;
    },
    unlockPartial: (id) => removingPartials.delete(id),
    finish: (id) => bindings.delete(id),
    async folderFor(id) {
      await ready;
      if (host) return activeHostFolder;
      const folder = (await (bindings.get(id) ?? saved(id))) ?? defaultFolder;
      if (folder === defaultFolder) await mkdir(folder, { recursive: true });
      return folder;
    },
    async receivedFolders() {
      await ready;
      const entries = await readdir(locations).catch((error) => { if (error.code !== "ENOENT") throw error; return []; });
      const folders = new Set([defaultFolder, getFolder()]);
      for (const name of entries) {
        const id = name.slice(0, -5);
        if (name.endsWith(".json") && transferId.test(id)) folders.add(await saved(id).catch(() => undefined));
      }
      return [...folders].filter(Boolean);
    },
    choose: () => configuration("change"),
  };
}

export async function checkIncomingSpace(folder, needed, largest) {
  const { free, total, fat32 } = await inspectFolder(folder);
  if (fat32 && largest >= 4 * 1024 ** 3) throw Error("This FAT32 inbox cannot store a file of 4 GiB or more.");
  if (total > 0 && needed > free) throw Error("There is not enough free space at the selected inbox location.");
}
