import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { once } from "node:events";

const root = await mkdtemp(join(tmpdir(), "nearshare-speed-"));
const link = join(root, "link");
Object.assign(process.env, {
  HOST: "127.0.0.1",
  PORT: "18938",
  LOG_LEVEL: "error",
  NEARSHARE_INBOX: root,
  NEARSHARE_ADMIN_LINK_FILE: link,
  NODE_ENV: "test",
  NEARSHARE_DEV_ALLOW_SELF_PAIR: "1",
});
const direct = process.argv.includes("--direct");
const size = 4 * 1024 ** 2,
  count = 128;
try {
  await import("../packages/host/server.js");
  const url = new URL(await readFile(link, "utf8"));
  const admin = new URLSearchParams(url.hash.slice(1)).get("admin");
  url.hostname = "127.0.0.1";
  async function api(path, token, data) {
    const response = await fetch(url.origin + "/api/" + path, {
      method: !data ? "GET" : Buffer.isBuffer(data) ? "PUT" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": Buffer.isBuffer(data) ? "application/octet-stream" : "application/json",
      },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  }
  await api("admin/settings", admin, { approval: false });
  const { code } = await api("admin/state", admin);
  const { token } = await api("pair", "", { code, deviceId: randomUUID() });
  assert.ok(token);
  if (direct) {
    for (const [role, secret] of [
      ["nearshare.host.v1", admin],
      ["nearshare.v1", token],
    ]) {
      const socket = new WebSocket(url.origin.replace("http:", "ws:") + "/events", [role, secret]);
      await once(socket, "open");
      const ack = new Promise((resolve) =>
        socket.addEventListener("message", (e) => {
          if (JSON.parse(e.data).type === "direct-ready") resolve();
        }),
      );
      socket.send(JSON.stringify({ type: "direct-ready", version: 1 }));
      await Promise.race([
        ack,
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("Direct handshake timed out")), 5000),
        ),
      ]);
    }
  }
  const block = Buffer.alloc(size, 43);
  const hash = createHash("sha256");
  for (let i = 0; i < count; i++) hash.update(block);
  const sha = hash.digest("hex");
  const cpu = process.cpuUsage(),
    start = performance.now();
  const session = await api("upload/session/start", token, {
    direct,
    preferredChunkSize: size,
    files: [{ name: "fixture.bin", size: size * count }],
  });
  assert.equal(Boolean(session.direct), direct);
  const route = "upload/session/" + session.uploadId;
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (cursor < count)
        await api(route + "/chunk?fileIndex=0&chunkIndex=" + cursor++, token, block);
    }),
  );
  const finalizing = performance.now();
  const { upload } = await api(route + "/complete", token, { sha256s: [sha] });
  assert.equal(upload.files[0].sha256, sha);
  const end = performance.now(),
    used = process.cpuUsage(cpu);
  console.log({
    direct,
    MiB: (count * size) / 1024 ** 2,
    MiBps: Math.round(512000 / (end - start)),
    elapsedMs: Math.round(end - start),
    finalizeMs: Math.round(end - finalizing),
    cpuMs: Math.round((used.user + used.system) / 1000),
    peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (dirname(root) === tmpdir() && basename(root).startsWith("nearshare-speed-"))
    await rm(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
}
