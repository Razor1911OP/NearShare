import { Capacitor, registerPlugin } from "@capacitor/core";

type Row = { key: string; value: string };
type Change = { puts: Row[]; deletes: string[]; reset?: boolean };
type Storage = { read(): Promise<Row[]>; update(change: Change): Promise<void> };

declare global { interface Window { nearShareHistory?: Storage } }

const sqlite = registerPlugin<{ read(): Promise<{ rows: Row[] }>; update(change: Change): Promise<void> }>("NearShareHistory");

let database: Promise<IDBDatabase> | undefined;
function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("nearshare-history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("entries", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => { database = undefined; throw error; });
  return database;
}

const indexed: Storage = {
  async read() {
    const db = await open();
    return new Promise<Row[]>((resolve, reject) => {
      const request = db.transaction("entries").objectStore("entries").getAll();
      request.onsuccess = () => resolve(request.result as Row[]);
      request.onerror = () => reject(request.error);
    });
  },
  async update(change) {
    const db = await open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction("entries", "readwrite");
      const store = tx.objectStore("entries");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("History update failed."));
      if (change.reset) store.clear();
      for (const key of change.deletes) store.delete(key);
      for (const row of change.puts) store.put(row);
    });
  },
};

export function historyStorage(): Storage {
  if (window.nearShareHistory) return window.nearShareHistory;
  if (Capacitor.isPluginAvailable("NearShareHistory")) return {
    read: async () => (await sqlite.read()).rows,
    update: (change) => sqlite.update(change),
  };
  return indexed;
}
