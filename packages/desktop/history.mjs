import { DatabaseSync } from "node:sqlite";

export function openHistory(path) {
  const database = new DatabaseSync(path);
  database.exec("CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  const rows = database.prepare("SELECT key, value FROM entries");
  const put = database.prepare("INSERT OR REPLACE INTO entries (key, value) VALUES (?, ?)");
  const remove = database.prepare("DELETE FROM entries WHERE key = ?");
  return {
    read: () => rows.all(),
    update({ reset, puts, deletes }) {
      database.exec("BEGIN");
      try {
        if (reset === true) database.exec("DELETE FROM entries");
        for (const key of deletes) remove.run(key);
        for (const { key, value } of puts) put.run(key, value);
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => database.close(),
  };
}
