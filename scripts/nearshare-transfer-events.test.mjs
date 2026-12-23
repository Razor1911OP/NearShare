import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import { fixture } from "./host-conformance-fixture.mjs";

async function until(find, description, timeout = 2500) {
  const end = Date.now() + timeout;
  do {
    const value = find();
    if (value) return value;
    await wait(50);
  } while (Date.now() < end);
  throw Error("Missing transfer event: " + description);
}

test("the one host socket reports acknowledged bytes, stalls, disconnect, and explicit pause", { timeout: 24_000 }, async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ base, admin, request, state }) => {
    const url = base.replace("http", "ws") + "/events";
    await request("/api/admin/settings", { token: admin, body: { approval: false } });
    async function pair(deviceId) {
      const { code } = await state();
      const response = await request("/api/pair", { body: { deviceId, code } });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    }
    const sender = await pair("wire-sender");
    const other = await pair("wire-unrelated");
    const open = (token, host = false) => {
      const socket = new WebSocket(url, [host ? "nearshare.host.v1" : "nearshare.v1", token]);
      const updates = [];
      socket.addEventListener("message", ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === "transfer-progress") updates.push(...message.transfers);
      });
      return { socket, updates };
    };
    const host = open(admin, true);
    const source = open(sender);
    const unrelated = open(other);
    try {
      await Promise.all([once(host.socket, "open"), once(source.socket, "open"), once(unrelated.socket, "open")]);
      const { instance } = await state();
      const response = await request("/api/upload/session/start", { token: sender, body: {
        targetId: instance, preferredChunkSize: 65536, files: [{ name: "fixture.bin", size: 131072 }],
      } });
      assert.equal(response.status, 200);
      const { uploadId } = await response.json();
      const path = "/api/upload/session/" + uploadId;
      const range = await fetch(base + path + "/chunk?fileIndex=0&chunkIndex=0", {
        method: "PUT", headers: { Authorization: "Bearer " + sender, "Content-Type": "application/octet-stream" },
        body: Buffer.alloc(65536),
      });
      assert.equal(range.status, 200);
      const active = await until(() => host.updates.find((item) => item.id === uploadId && item.state === "active" && item.done === 65536), "acknowledged bytes");
      assert.equal(active.total, 131072);
      await until(() => host.updates.find((item) => item.id === uploadId && item.state === "stalled"), "stalled", 12_000);
      source.socket.close();
      await until(() => host.updates.find((item) => item.id === uploadId && item.state === "waiting"), "waiting for sender");
      assert.equal((await request(path + "/control", { token: admin, body: { state: "paused" } })).status, 200);
      await until(() => host.updates.find((item) => item.id === uploadId && item.state === "paused"), "paused");
      assert.equal(unrelated.updates.some((item) => item.id === uploadId), false);
    } finally { [host, source, unrelated].forEach(({ socket }) => socket.close()); }
  });
});
