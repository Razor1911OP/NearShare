import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHistory } from "../packages/desktop/history.mjs";

test("desktop history survives a reopen and clears transactionally", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nearshare-history-test-"));
  const path = join(directory, "history.sqlite");
  let storage = openHistory(path);
  const entry = { id: "transfer-id", status: "Sending", files: [{ name: "nested/test.txt", bytes: 4 }] };
  try {
    storage.update({ puts: [{ key: entry.id, value: JSON.stringify(entry) }], deletes: [] });
    storage.update({ puts: [{ key: entry.id, value: JSON.stringify({ ...entry, status: "Completed" }) }], deletes: [] });
    storage.close();
    storage = openHistory(path);
    assert.deepEqual(storage.read().map(({ value }) => JSON.parse(value)), [{ ...entry, status: "Completed" }]);
    assert.throws(() => storage.update({ reset: true, puts: [{ key: entry.id, value: null }], deletes: [] }));
    assert.equal(storage.read().length, 1);
    storage.update({ reset: true, puts: [{ key: "@settings", value: JSON.stringify({ enabled: false }) }], deletes: [] });
    assert.deepEqual(storage.read().map(({ key }) => key), ["@settings"]);
  } finally {
    storage.close();
  }
});
