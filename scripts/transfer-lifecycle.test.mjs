import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { DAY, transferState } from "../packages/host/transfer-state.mjs";
import { openPartialCleanup, partialAge } from "../packages/host/partial-cleanup.mjs";
import { openDeviceNames } from "../packages/host/device-names.mjs";
import packs from "../packages/shared/device-name-packs.json" with { type: "json" };

test("transfer state reflects byte activity, sender presence, control and abandonment", () => {
  const base = { lastActivity: 1000, connected: true };
  assert.equal(transferState({ ...base, now: 10999 }), "active");
  assert.equal(transferState({ ...base, now: 11000 }), "stalled");
  assert.equal(transferState({ ...base, now: 2000, connected: false }), "waiting");
  assert.equal(transferState({ ...base, now: 2000, control: "paused" }), "paused");
  assert.equal(transferState({ ...base, now: 2000, control: "cancelled" }), "cancelled");
  assert.equal(transferState({ ...base, now: DAY + 1001, verifying: true }), "verifying");
  assert.equal(transferState({ ...base, now: DAY + 1001, control: "paused" }), "abandoned");
  assert.ok(!partialAge(0, 8 * DAY - 1).eligible);
  assert.ok(partialAge(0, 8 * DAY).eligible);
});

test("explicit cleanup only removes expired managed partials and logs them after a restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "nearshare-retention-"));
  const now = Date.now();
  const sessions = new Map();
  const options = { sessions, protectedSession: () => false, lock: () => true, forget: (id) => sessions.delete(id), now: () => now };
  const janitor = openPartialCleanup(root, options);
  async function make(status, age, marker = true, userFile = false) {
    const id = randomUUID();
    const folder = join(root, `2020-01-01T12-00-00-000Z-${id.slice(0, 8)}`);
    await mkdir(join(folder, ".chunks"), { recursive: true });
    if (marker) await janitor.record(folder, id);
    await writeFile(join(folder, ".chunks", "direct-0.part"), "safe test");
    if (userFile) await writeFile(join(folder, "photos.zip"), "keep");
    await writeFile(join(folder, ".session.json"), JSON.stringify({ uploadId: id, status, updatedAt: new Date(now - age).toISOString() }));
    return folder;
  }
  try {
    const expired = await make("active", 9 * DAY);
    const resumed = await make("active", 20_000);
    const complete = await make("completed", 12 * DAY);
    const unknown = await make("active", 12 * DAY, false);
    const personal = await make("active", 12 * DAY, true, true);
    assert.equal((await janitor.clean({ dryRun: true })).entries.length, 1);
    assert.equal((await janitor.clean({ automatic: true })).reclaimed, 0);
    assert.ok((await janitor.clean()).reclaimed >= 9);
    await assert.rejects(readFile(join(expired, ".session.json")), { code: "ENOENT" });
    for (const retained of [resumed, complete, unknown, personal]) {
      assert.equal(await readFile(join(retained, ".chunks", "direct-0.part"), "utf8"), "safe test");
    }
    assert.equal(openPartialCleanup(root, options).expire()[0].status, "Expired and removed");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("device names are optional, unique, and stable across rejoin, rename, and restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "nearshare-names-"));
  let at = 1000;
  const file = join(root, "names.json");
  try {
    const names = openDeviceNames(file, { now: () => at });
    const devices = ["a", "b", "c"].map((id) => ({ id, name: "My phone" }));
    assert.ok(packs.heroic.length >= 60);
    assert.equal(new Set(packs.heroic.map((name) => name.toLowerCase())).size, packs.heroic.length);
    const originals = devices.map((device) => names.identify(device).name);
    assert.equal(new Set(originals).size, 3);
    for (const device of devices) names.seen(device.id);
    assert.equal(names.identify(devices[0]).name, originals[0]);
    names.rename("a", "Pocket Tester");
    names.rename("b", "Pocket Tester");
    const restored = openDeviceNames(file, { now: () => at });
    assert.equal(restored.identify(devices[0]).name, "Pocket Tester");
    assert.equal(restored.identify(devices[1]).name, "Pocket Tester 2");
    at += 31 * DAY;
    restored.prune((id) => id === "a");
    assert.deepEqual(restored.list().map((row) => row.id), ["a"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
