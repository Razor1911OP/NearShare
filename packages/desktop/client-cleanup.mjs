import { app } from "electron";
import { appendFile, lstat, readFile, readdir, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const marker = ".nearshare-receive";
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const policy = { autoClean: false, abandonHours: 24, retentionDays: 7 };
const day = 86_400_000;

export async function markClientPartial(folder, id) {
  try { await writeFile(join(folder, marker), id, { flag: "wx", mode: 0o600 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
}

export function clientCleanup(storage) {
  const config = join(app.getPath("userData"), "client-cleanup.json");
  const log = join(app.getPath("userData"), "client-cleanup.log");
  let busy = false;
  async function inspect(folder, id, expected) {
    const base = join(folder, id);
    if (!(await lstat(base)).isDirectory() || await realpath(base) !== join(expected, id)) return;
    const members = await readdir(base, { withFileTypes: true });
    if (members.some((entry) => !entry.isFile() || (entry.name !== marker && !/^[a-f\d]{64}$/.test(entry.name)))) return;
    if ((await readFile(join(base, marker), "utf8")).trim() !== id) return;
    let newest = 0;
    let bytes = 0;
    for (const member of members) {
      const info = await lstat(join(base, member.name));
      if (!info.isFile()) return;
      newest = Math.max(newest, info.mtimeMs);
      if (member.name !== marker) bytes += info.size;
    }
    return { base, members, newest, bytes };
  }
  return async ({ rules, confirmed = false, automatic = false } = {}) => {
    const previous = await readFile(config, "utf8").then(JSON.parse, (error) => { if (error.code === "ENOENT") return {}; throw error; });
    const settings = { ...policy, ...previous, ...rules };
    if (typeof settings.autoClean !== "boolean" || !Number.isInteger(settings.abandonHours) || settings.abandonHours < 1 || settings.abandonHours > 168 ||
        !Number.isInteger(settings.retentionDays) || settings.retentionDays < 1 || settings.retentionDays > 365) throw Error("Enter a valid retention period.");
    if (rules) await writeFile(config, JSON.stringify(settings), { mode: 0o600 });
    if (busy || (automatic && !settings.autoClean)) return { rules: settings, entries: [], reclaimed: 0, recent: [] };
    busy = true;
    const entries = [];
    let reclaimed = 0;
    try {
      const parsed = await readFile(log, "utf8").catch(() => "");
      const recent = parsed.split("\n").filter(Boolean).slice(-24).map(JSON.parse);
      for (const inbox of await storage.receivedFolders()) {
        const folder = join(inbox, ".partial");
        const expected = await realpath(folder).catch(() => "");
        const parent = await realpath(inbox).catch(() => "");
        if (!parent || expected !== join(parent, ".partial")) continue;
        for (const node of await readdir(folder, { withFileTypes: true })) {
          const id = node.name;
          if (!node.isDirectory() || !uuid.test(id)) continue;
          const row = await inspect(folder, id, expected).catch(() => null);
          if (!row || storage.isReceiving(id)) continue;
          const age = Date.now() - row.newest;
          const abandon = settings.abandonHours * day / 24;
          const expires = row.newest + abandon + settings.retentionDays * day;
          const eligible = Date.now() >= expires;
          if (age < abandon) continue;
          const name = "Received transfer " + id.slice(0, 8);
          if (eligible && (confirmed || automatic) && storage.lockPartial(id)) {
            try {
              const safe = await inspect(folder, id, expected);
              if (!safe || safe.newest !== row.newest) continue;
              for (const member of safe.members) if (member.name !== marker) await unlink(join(safe.base, member.name));
              await unlink(join(safe.base, marker));
              await rmdir(safe.base);
              const record = { id, name, status: "Expired and removed", reclaimed: safe.bytes, at: Date.now() };
              await appendFile(log, JSON.stringify(record) + "\n");
              recent.push(record);
              reclaimed += safe.bytes;
            } finally { storage.unlockPartial(id); }
          } else entries.push({ id, name, bytes: row.bytes, expires, eligible });
        }
      }
      return { rules: settings, entries, reclaimed, recent: recent.slice(-24) };
    } finally { busy = false; }
  };
}
