import { create } from "zustand";
import type { HostUpload } from "@nearshare/shared/protocol";
import type { TransferFile } from "../nearshare/types";
import { historyStorage } from "./storage";

export type HistoryStatus = "Queued" | "Sending" | "Paused" | "Completed" | "Failed" | "Cancelled";
export type HistoryEntry = {
  id: string;
  direction: "Sent" | "Received";
  files: TransferFile[];
  sources?: { uri: string; name: string; relativePath: string; bytes: number }[];
  bytes: number;
  device: string;
  targetId?: string;
  host: string;
  hostBase: string;
  localHost: boolean;
  startedAt: number;
  finishedAt?: number;
  mode?: "Turbo" | "Private";
  status: HistoryStatus;
  speedMbps?: number;
  verified: boolean;
  error?: string;
  resumable?: boolean;
};
type Preferences = { enabled: boolean; days: number; clearOnLeave: boolean; since: number };
const defaults: Preferences = { enabled: true, days: 0, clearOnLeave: false, since: 0 };
const settingsKey = "@settings";
const calendarDay = 86_400_000;

export const useHistory = create<{
  entries: HistoryEntry[];
  preferences: Preferences;
  state: "loading" | "ready" | "error";
  error?: string;
}>(() => ({ entries: [], preferences: defaults, state: "loading" }));

const deleted = new Map<string, number>();
let loaded = false;
let queue = Promise.resolve();
function earliest(prefs: Preferences) {
  return Math.max(prefs.since, prefs.days ? Date.now() - prefs.days * calendarDay : 0);
}
function row(key: string, value: unknown) {
  return { key, value: JSON.stringify(value) };
}
function reportError(error: unknown) {
  useHistory.setState({ state: "error", error: error instanceof Error ? error.message : "History storage is unavailable." });
}
async function load() {
  if (loaded) return;
  const entries: HistoryEntry[] = [];
  const storage = historyStorage();
  const rows = await storage.read();
  const settings = rows.find(({ key }) => key === settingsKey);
  const preferences = settings ? { ...defaults, ...JSON.parse(settings.value) } as Preferences : defaults;
  const expired: string[] = [];
  const since = earliest(preferences);
  for (const { key, value } of rows) {
    if (key === settingsKey) continue;
    const record = JSON.parse(value);
    if (!preferences.enabled || (record.deletedAt ?? record.finishedAt ?? record.startedAt) < since) expired.push(key);
    else if (record.deletedAt) deleted.set(key, record.deletedAt);
    else entries.push(record.status === "Sending" || record.status === "Queued" ? { ...record, status: "Paused" } : record);
  }
  if (expired.length) await storage.update({ puts: [], deletes: expired });
  loaded = true;
  useHistory.setState({ entries, preferences, state: "ready", error: undefined });
}

function schedule(action: () => Promise<void> = async () => {}) {
  const pending = queue.then(async () => { await load(); await action(); });
  queue = pending.catch(reportError);
  return pending;
}

export function loadHistory() {
  return schedule(async () => { useHistory.setState({ state: "ready", error: undefined }); }).catch(() => {});
}

export function saveHistory(updates: HistoryEntry[], replaced?: string) {
  return schedule(async () => {
    const { entries, preferences } = useHistory.getState();
    if (!preferences.enabled) return;
    const current = new Map(entries.map((entry) => [entry.id, entry]));
    const pending = [];
    const since = earliest(preferences);
    const expired = entries.filter((entry) => (entry.finishedAt ?? entry.startedAt) < since).map(({ id }) => id);
    for (const id of expired) current.delete(id);
    const replaces = replaced && !updates.some(({ id }) => id === replaced) ? replaced : undefined;
    const previousAttempt = replaces ? current.get(replaces) : undefined;
    for (const entry of updates) {
      if (deleted.has(entry.id) || entry.startedAt <= preferences.since || (entry.finishedAt ?? entry.startedAt) < since) continue;
      const previous = current.get(entry.id) ?? previousAttempt;
      if (previous?.status === "Completed" && entry.status !== "Completed") continue;
      const next = previous ? {
        ...previous,
        ...entry,
        ...(entry.status === "Completed" ? { error: undefined } : {}),
        mode: entry.mode ?? previous.mode,
        device: entry.device === "Unknown device" ? previous.device : entry.device,
        startedAt: Math.min(entry.startedAt, previous.startedAt),
      } : entry;
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      pending.push(row(next.id, next));
      current.set(next.id, next);
    }
    if (!expired.length && !replaces && !pending.length) return;
    if (replaces) current.delete(replaces);
    await historyStorage().update({ puts: pending, deletes: replaces ? [...expired, replaces] : expired });
    useHistory.setState({ entries: [...current.values()], state: "ready", error: undefined });
  }).catch(() => {});
}

export function deleteHistoryEntry(id: string) {
  return schedule(async () => {
    const at = Date.now();
    await historyStorage().update({ puts: [row(id, { deletedAt: at })], deletes: [] });
    deleted.set(id, at);
    useHistory.setState(({ entries }) => ({ entries: entries.filter((entry) => entry.id !== id) }));
  });
}

export function setHistoryPreferences(change: Partial<Preferences>, clear = false) {
  return schedule(async () => {
    const current = useHistory.getState();
    const preferences = { ...current.preferences, ...change };
    if (clear || !preferences.enabled || !current.preferences.enabled) preferences.since = Date.now();
    const reset = clear || !preferences.enabled;
    const since = earliest(preferences);
    const entries = reset ? [] : current.entries.filter((entry) => (entry.finishedAt ?? entry.startedAt) >= since);
    const kept = new Set(entries.map(({ id }) => id));
    const expired = current.entries.filter(({ id }) => !kept.has(id)).map(({ id }) => id);
    for (const [id, at] of deleted) if (at < since) expired.push(id);
    await historyStorage().update({ puts: [row(settingsKey, preferences)], deletes: expired, reset });
    for (const id of expired) deleted.delete(id);
    if (reset) deleted.clear();
    useHistory.setState({ entries, preferences, state: "ready", error: undefined });
  });
}

export function clearHistoryOnLeave() {
  return schedule(async () => {
    if (!useHistory.getState().preferences.clearOnLeave) return;
    const preferences = { ...useHistory.getState().preferences, since: Date.now() };
    await historyStorage().update({ puts: [row(settingsKey, preferences)], deletes: [], reset: true });
    deleted.clear();
    useHistory.setState({ preferences, entries: [] });
  }).catch(() => {});
}

export function historyFromUploads(uploads: HostUpload[], context: {
  selfId: string; host: string; hostBase: string; localHost: boolean; devices: { id: string; name: string }[];
}) {
  return uploads.flatMap((upload): HistoryEntry[] => {
    const sent = upload.senderId === context.selfId || (context.localHost && upload.senderRole === "host");
    const toHost = upload.targetRole === "host" || !upload.targetId;
    const addressed = upload.targetId === context.selfId || (context.localHost && toHost);
    if (!sent && !addressed) return [];
    const finishedAt = Date.parse(upload.receivedAt);
    if (!Number.isFinite(finishedAt)) return [];
    return [{
      id: upload.uploadId, direction: sent ? "Sent" : "Received", files: upload.files.map(({ originalName, relativePath, bytes, mimeType, sha256 }) => ({ originalName, relativePath, bytes, mimeType, sha256 })),
      bytes: upload.totalBytes, status: "Completed", verified: upload.verified === true, mode: upload.mode,
      startedAt: (upload.startedAt && Date.parse(upload.startedAt)) || finishedAt, finishedAt,
      host: context.host, localHost: context.localHost, hostBase: context.hostBase,
      device: sent ? (toHost ? context.host : context.devices.find(({ id }) => id === upload.targetId)?.name ?? "Unknown device") : upload.senderName,
      targetId: sent && !toHost ? upload.targetId : undefined,
    }];
  });
}
