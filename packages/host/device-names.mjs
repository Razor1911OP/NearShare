import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import packs from "@nearshare/shared/device-name-packs" with { type: "json" };

export const nameStyles = ["heroic", "planets", "animals", "device"];
const label = (value) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 70);
const key = (value) => value.normalize("NFKC").toLowerCase();
const MONTH = 30 * 86_400_000;

export function openDeviceNames(file, { now = Date.now, reserved = [] } = {}) {
  let state = { style: "heroic", autoRemove: true, devices: [] };
  try { state = { ...state, ...JSON.parse(readFileSync(file, "utf8")) }; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const rows = new Map(state.devices.map((row) => [row.id, row]));

  function save() {
    const temp = file + "." + randomUUID() + ".tmp";
    writeFileSync(temp, JSON.stringify({ ...state, devices: [...rows.values()] }) + "\n", { flag: "wx", mode: 0o600, flush: true });
    renameSync(temp, file);
  }
  function claim(id, base) {
    const blocked = new Set([...reserved.map(key), ...[...rows.values()].filter((row) => row.id !== id).map((row) => key(row.name))]);
    let name = base;
    for (let suffix = 2; blocked.has(key(name)); suffix++) name = base.slice(0, 62) + " " + suffix;
    return name;
  }
  function automatic(id, own) {
    const pack = packs[state.style];
    return claim(id, pack ? pack[createHash("sha256").update(id).digest().readUInt32BE() % pack.length] : own);
  }
  function identify(device) {
    let row = rows.get(device.id);
    if (!row) {
      const own = label(device.name) || "Nearby device";
      row = { id: device.id, own, name: automatic(device.id, own), custom: false, lastSeen: 0, created: now() };
      rows.set(device.id, row);
      save();
    }
    return { ...device, name: row.name };
  }
  function seen(id, kind) {
    const row = rows.get(id);
    if (!row) return;
    row.lastSeen = now();
    if (kind) row.kind = kind;
    save();
  }
  function prune(online) {
    if (!state.autoRemove) return;
    let changed = false;
    for (const [id, row] of rows) if (!online(id) && now() - (row.lastSeen || row.created) >= MONTH) {
      rows.delete(id);
      changed = true;
    }
    if (changed) save();
  }
  return {
    identify, seen, prune, name: (id) => rows.get(id)?.name,
    list: () => [...rows.values()].filter((row) => row.lastSeen > 0),
    preferences: () => ({ style: state.style, autoRemove: state.autoRemove }),
    configure({ style, autoRemove }) {
      if (typeof autoRemove === "boolean") state.autoRemove = autoRemove;
      if (nameStyles.includes(style) && style !== state.style) {
        state.style = style;
        for (const row of rows.values()) if (!row.custom) row.name = automatic(row.id, row.own);
      }
      save();
    },
    rename(id, value) {
      const row = rows.get(id);
      const name = label(value);
      if (!row || !name) return false;
      row.name = claim(id, name);
      row.custom = true;
      save();
      return true;
    },
    remove(id) { if (rows.delete(id)) save(); },
  };
}
