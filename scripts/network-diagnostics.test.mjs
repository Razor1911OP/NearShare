import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { once } from "node:events";
import test from "node:test";
import { diagnoseError } from "../packages/ui/src/features/nearshare/diagnostic-errors.mjs";

test("classifies explicit failures and leaves opaque browser errors unclassified", () => {
  const cases = [
    ["TimeoutError: timed out", "timeout"],
    ["ECONNREFUSED", "refused"],
    ["ERR_NAME_NOT_RESOLVED", "dns"],
    ["ERR_CLEARTEXT_NOT_PERMITTED", "cleartext-blocked"],
    ["TypeError: Failed to fetch", "unclassified"],
  ];
  for (const [message, kind] of cases) {
    assert.equal(diagnoseError(new Error(message), "http://host").kind, kind);
  }
  assert.equal(diagnoseError("Failed to fetch", "http://host", "https:").kind, "cleartext-blocked");
});

test("occupied port falls back and every diagnostic uses the bound port", async () => {
  const blocker = createServer();
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const { port } = blocker.address();
  const temp = await realpath(tmpdir());
  const inbox = await mkdtemp(join(temp, "nearshare-diagnostics-"));
  const link = join(inbox, "admin-link.txt");
  const child = spawn(process.execPath, ["packages/host/server.js"], {
    env: { ...process.env, HOST: "0.0.0.0", PORT: String(port), LOG_LEVEL: "info", NEARSHARE_INBOX: inbox, NEARSHARE_ADMIN_LINK_FILE: link, NODE_ENV: "test", NEARSHARE_DEV_ALLOW_SELF_PAIR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stderr.on("data", (bytes) => { output += bytes; });
  try {
    await Promise.race([
      new Promise((resolve, reject) => {
        child.stdout.on("data", (bytes) => {
          output += bytes;
          const match = output.match(/Server listening at http:\/\/127\.0\.0\.1:(\d+)/);
          if (match) resolve(Number(match[1]));
        });
        child.once("close", () => reject(new Error(output || "Server stopped before reporting a port")));
        child.once("error", reject);
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error(output)), 8000).unref()),
    ]).then(async (boundPort) => {
      assert.ok(boundPort > port && boundPort <= port + 31);
      const base = `http://127.0.0.1:${boundPort}`;
      let admin;
      for (let attempt = 0; attempt < 30 && !admin; attempt++) {
        try { admin = new URLSearchParams(new URL(await readFile(link, "utf8")).hash.slice(1)).get("admin"); }
        catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
      }
      assert.ok(admin);
      const adminHeaders = { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" };
      const health = await (await fetch(base + "/api/health")).json();
      const report = await (await fetch(base + "/api/diagnostics", { headers: adminHeaders })).json();
      const qr = await (await fetch(base + "/api/qr", { headers: adminHeaders })).json();
      assert.equal(health.port, boundPort);
      assert.equal(report.port, boundPort);
      assert.equal(report.boundAddress, "0.0.0.0");
      assert.equal(new URL(qr.url).port, String(boundPort));
      assert.equal(new URL(report.primaryLanUrl).port, String(boundPort));
      await fetch(base + "/api/admin/settings", { method: "POST", headers: adminHeaders, body: JSON.stringify({ approval: false }) });
      const state = await (await fetch(base + "/api/admin/state", { headers: adminHeaders })).json();
      assert.deepEqual(state.portFallback, { preferred: port, bound: boundPort });
      const grant = await (await fetch(base + "/api/pair", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: state.code }),
      })).json();
      assert.ok(grant.token);
      const socket = new WebSocket(`ws://127.0.0.1:${boundPort}/events?diagnostic=1`, ["nearshare.v1", grant.token]);
      const message = await Promise.race([
        once(socket, "message").then(([event]) => event),
        new Promise((_, reject) => setTimeout(() => reject(new Error("WebSocket probe timed out")), 3000).unref()),
      ]);
      socket.close();
      assert.equal(JSON.parse(message.data).type, "diagnostic");
      const payload = Buffer.from("NearShare diagnostic payload");
      const reply = await fetch(base + "/api/diagnostics/transfer", {
        method: "POST", headers: { "Content-Type": "application/octet-stream", Authorization: `Bearer ${grant.token}` }, body: payload,
      });
      assert.equal(reply.status, 200);
      assert.deepEqual(Buffer.from(await reply.arrayBuffer()), payload);
    });
  } finally {
    blocker.close();
    if (child.exitCode === null && child.signalCode === null) {
      const finished = once(child, "exit");
      child.kill();
      await finished;
    }
    const resolved = await realpath(inbox);
    if (dirname(resolved) === temp && basename(resolved).startsWith("nearshare-diagnostics-")) {
      await rm(resolved, { recursive: true, force: true });
    }
  }
});

