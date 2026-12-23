import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DAY } from "./transfer-state.mjs";

const owner = ".nearshare-partial";
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const folderPattern = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f\d]{8}$/i;
const allowedRoot = new Set([owner, ".chunks", ".session.json", ".session.json.tmp"]);
const defaults = { autoClean: false, abandonHours: 24, retentionDays: 7 };
export const partialAge = (last, now, rules = defaults) => {
  const abandoned = last + rules.abandonHours * DAY / 24;
  return { abandoned, expires: abandoned + rules.retentionDays * DAY, stale: now >= abandoned, eligible: now >= abandoned + rules.retentionDays * DAY };
};

async function inspectTree(parent, root = true) {
  let bytes = 0;
  for (const row of await fs.promises.readdir(parent, { withFileTypes: true })) {
    if (root && !allowedRoot.has(row.name)) throw Error("Inbox contains saved files.");
    if (!root && !/^(?:f-\d+|c-\d+\.part(?:\.tmp)?|data-\d+\.part|direct-\d+\.part)$/.test(row.name)) throw Error("Unknown partial file.");
    if (row.isSymbolicLink()) throw Error("Linked files are protected.");
    const child = path.join(parent, row.name);
    if (row.isDirectory()) bytes += await inspectTree(child, false);
    else if (row.isFile()) bytes += (await fs.promises.stat(child)).size;
    else throw Error("Unsupported storage entry.");
  }
  return bytes;
}

export function openPartialCleanup(inbox, { sessions, protectedSession, lock, forget, report, now = Date.now }) {
  const configFile = path.join(inbox, ".nearshare-cleanup.json");
  const auditFile = path.join(inbox, ".nearshare-cleanup.log");
  let rules = defaults;
  let recent = [];
  let running = false;
  try { rules = { ...defaults, ...JSON.parse(fs.readFileSync(configFile, "utf8")) }; }
  catch (error) { if (error.code !== "ENOENT") report?.("Cleanup settings unavailable", error); }
  try {
    recent = fs.readFileSync(auditFile, "utf8").trim().split("\n").filter(Boolean).slice(-80).map((line) => JSON.parse(line))
      .filter((entry) => entry.status === "Expired and removed");
  } catch (error) { if (error.code !== "ENOENT") report?.("Cleanup log unavailable", error); }

  async function record(uploadRoot, id) {
    if (!UUID.test(id)) throw Error("Invalid partial transfer identity.");
    await fs.promises.writeFile(path.join(uploadRoot, owner), id, { flag: "wx", mode: 0o600 });
  }

  async function candidates(at = now()) {
    const found = [];
    for (const entry of await fs.promises.readdir(inbox, { withFileTypes: true })) {
      if (!entry.isDirectory() || !folderPattern.test(entry.name)) continue;
      const root = path.join(inbox, entry.name);
      try {
        const marker = path.join(root, owner);
        if (!(await fs.promises.lstat(marker)).isFile()) continue;
        const id = (await fs.promises.readFile(marker, "utf8")).trim();
        if (!UUID.test(id) || !entry.name.endsWith(id.slice(0, 8))) continue;
        const manifest = await fs.promises.readFile(path.join(root, ".session.json"), "utf8")
          .then((raw) => JSON.parse(raw), (error) => { if (error.code === "ENOENT") return undefined; throw error; });
        if (manifest && (manifest.uploadId !== id || manifest.status !== "active")) continue;
        const session = sessions.get(id);
        if (session && (session.status !== "active" || protectedSession(session))) continue;
        const modified = (await fs.promises.lstat(root)).mtimeMs;
        const last = Date.parse(session?.updatedAt ?? manifest?.updatedAt) || modified;
        const age = partialAge(last, at, rules);
        if (!age.stale) continue;
        const bytes = await inspectTree(root);
        found.push({ id, root, orphan: !manifest, name: manifest?.files?.[0]?.originalName || "Unfinished transfer", last, bytes, ...age });
      } catch (error) {
        if (error.code !== "ENOENT") report?.("Protected unreadable partial " + entry.name, error);
      }
    }
    return found.sort((a, b) => a.expires - b.expires);
  }

  async function inspect() {
    return { rules, recent, entries: (await candidates()).map(({ root: _, ...entry }) => entry) };
  }

  async function clean({ automatic = false, dryRun = false } = {}) {
    if (dryRun || running || (automatic && !rules.autoClean)) return { reclaimed: 0, ...await inspect() };
    running = true;
    let reclaimed = 0;
    try {
      for (const row of await candidates()) {
        if (!row.eligible) continue;
        const session = sessions.get(row.id);
        if (session && !lock(session)) continue;
        try {
          if (await fs.promises.realpath(row.root) !== path.join(await fs.promises.realpath(inbox), path.basename(row.root))) continue;
          const bytes = await inspectTree(row.root);
          const again = sessions.get(row.id);
          if (again && (!partialAge(Date.parse(again.updatedAt), now(), rules).eligible || again.status !== "active")) continue;
          const audit = { id: row.id, name: row.name, at: now(), reclaimed: bytes, status: "Expired and removed" };
          await fs.promises.appendFile(auditFile, JSON.stringify({ ...audit, status: "Removing expired partial" }) + "\n");
          await fs.promises.rm(row.root, { recursive: true });
          forget(row.id);
          await fs.promises.appendFile(auditFile, JSON.stringify(audit) + "\n");
          recent = [...recent, audit].slice(-40);
          reclaimed += bytes;
        } catch (error) { report?.("Could not remove expired partial " + row.id, error); }
        finally { if (session) session.cleaning = false; }
      }
      return { reclaimed, ...await inspect() };
    } finally { running = false; }
  }

  function configure(change) {
    if (change.autoClean !== undefined && typeof change.autoClean !== "boolean") throw Error("Choose whether auto-clean is enabled.");
    for (const [name, max] of [["abandonHours", 168], ["retentionDays", 365]]) if (change[name] !== undefined &&
      (!Number.isInteger(change[name]) || change[name] < 1 || change[name] > max)) throw Error("Enter a valid retention period.");
    const next = { autoClean: change.autoClean ?? rules.autoClean, abandonHours: change.abandonHours ?? rules.abandonHours, retentionDays: change.retentionDays ?? rules.retentionDays };
    const temp = configFile + "." + randomUUID() + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(next), { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temp, configFile);
    rules = next;
    return rules;
  }
  return { record, inspect, clean, configure, rules: () => rules, expire: () => recent };
}
