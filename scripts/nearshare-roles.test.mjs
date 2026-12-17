import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, realpath, rmdir, stat, writeFile } from "node:fs/promises";
import { tmpdir, networkInterfaces } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:net";
import test from "node:test";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";
import { makeClaimProof, openPairingReply } from "../packages/shared/private-record.mjs";
import { privateFetch, UnverifiedPrivateResponse } from "../packages/shared/private-fetch.mjs";
import { privateProofHeader, protectHttpRequest } from "../packages/shared/private-http.mjs";
import { createPrivateSocketCodec, privateSocketProof, privateSocketProtocol } from "../packages/shared/private-socket.mjs";
import { socketReplacedCode, socketReplacedReason } from "../packages/shared/socket.mjs";

async function fixture(env, run) {
  const temp = await realpath(tmpdir());
  const inbox = await mkdtemp(join(temp, "nearshare-role-test-"));
  const blocker = createServer().listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const { port } = blocker.address();
  const stopped = once(blocker, "close");
  blocker.close();
  await stopped;
  let child;
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
  async function start() {
    const info = join(inbox, `admin-link-${randomUUID()}.txt`);
    child = spawn(process.execPath, ["--no-strip-types", "packages/host/server.js"], {
      env: { ...process.env, PORT: String(port), HOST: "0.0.0.0", NEARSHARE_INBOX: inbox, NEARSHARE_ADMIN_LINK_FILE: info, LOG_LEVEL: "warn", ...env },
      stdio: ["ignore", "ignore", "inherit"],
    });
    let dashboard;
    for (let i = 0; i < 100 && !dashboard; i++) {
      try { dashboard = new URL(await readFile(info, "utf8")); } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
      if (child.exitCode !== null) throw new Error("Host exited during startup");
    }
    assert.ok(dashboard);
    const base = dashboard.origin.replace("localhost", "127.0.0.1");
    const admin = new URLSearchParams(dashboard.hash.slice(1)).get("admin");
    const request = (route, { token, body, method, origin = base, browserOrigin } = {}) => fetch(origin + route, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(browserOrigin ? { Origin: browserOrigin } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      redirect: "manual", ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const state = async () => (await request("/api/admin/state", { token: admin })).json();
    return { base, admin, inbox, request, state, restart: async () => { await stop(); return start(); } };
  }
  try {
    await run(await start());
  } finally {
    await stop();
    const actual = await realpath(inbox);
    if (dirname(actual) === temp && basename(actual).startsWith("nearshare-role-test-")) await rm(actual, { recursive: true });
  }
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("revocation cancels a streaming upload and keeps acknowledged chunks resumable", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ base, admin, inbox, request, state }) => {
    const deviceId = "upload-client";
    assert.equal((await request("/api/admin/settings", { token: admin, body: { approval: false } })).status, 200);
    const pair = async () => {
      const response = await request("/api/pair", { body: { code: (await state()).code, deviceId, name: "Upload client" } });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    };
    const token = await pair();
    const metadata = { preferredChunkSize: 64 * 1024, files: [{ name: "resumable.bin", size: 65537 }] };
    const start = await request("/api/upload/session/start", { token, body: metadata });
    assert.equal(start.status, 200);
    const { uploadId } = await start.json();
    const chunk = await fetch(`${base}/api/upload/session/${uploadId}/chunk?fileIndex=0&chunkIndex=0`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
      body: Buffer.alloc(65536, 5),
    });
    assert.equal(chunk.status, 200);
    const boundary = "nearshare-test-boundary";
    const encoder = new TextEncoder();
    let source;
    const body = new ReadableStream({ start(controller) { source = controller; } });
    source.enqueue(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="streaming.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`));
    source.enqueue(Buffer.alloc(65536, 7));
    const cancelled = fetch(base + "/api/upload", {
      method: "POST", duplex: "half", body,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/form-data; boundary=${boundary}` },
      signal: AbortSignal.timeout(10000),
    }).then(response => ({ status: response.status }), error => ({ error }));
    try {
      let partial;
      for (let attempt = 0; attempt < 100 && !partial; attempt++) {
        for (const dir of await readdir(inbox, { withFileTypes: true })) {
          if (!dir.isDirectory()) continue;
          const path = join(inbox, dir.name, "streaming.bin");
          if ((await stat(path).catch(() => null))?.size > 0) partial = path;
        }
        if (!partial) await delay(25);
      }
      assert.ok(partial, "Host is writing the streaming upload");
      assert.equal((await request(`/api/admin/devices/${deviceId}`, { method: "DELETE", token: admin })).status, 200);
      const result = await cancelled;
      assert.ok(result.status === 401 || (result.error && result.error.name !== "TimeoutError"), "Revocation ends the active request");
      for (let attempt = 0; attempt < 100 && await stat(partial).catch(() => null); attempt++) await delay(25);
      await assert.rejects(stat(partial), { code: "ENOENT" });
      assert.deepEqual((await (await request("/api/history", { token: admin })).json()).uploads, []);
      const freshToken = await pair();
      const resume = await request("/api/upload/session/start", {
        token: freshToken, body: { ...metadata, resumeUploadId: uploadId },
      });
      assert.equal(resume.status, 200);
      const resumed = await resume.json();
      assert.equal(resumed.uploadId, uploadId);
      assert.deepEqual(resumed.files[0].uploadedChunks, [0]);
    } finally {
      try { source.close(); } catch {}
    }
  });
});
function event(socket, name) {
  return Promise.race([once(socket, name), delay(5000).then(() => { throw new Error("WebSocket event missing: " + name); })]);
}

function messageOfType(socket, type) {
  return new Promise((resolve, reject) => {
    const listener = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type !== type) return;
      clearTimeout(timeout);
      socket.removeEventListener("message", listener);
      resolve(message);
    };
    const timeout = setTimeout(() => {
      socket.removeEventListener("message", listener);
      reject(new Error("WebSocket message missing: " + type));
    }, 5000);
    socket.addEventListener("message", listener);
  });
}

test("the loopback host identity participates without pairing and exchanges files and notes", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ base, admin, request, state }) => {
    const { code, instance } = await state();
    const url = base.replace("http", "ws") + "/events";
    const host = new WebSocket(url, ["nearshare.host.v1", admin]);
    let client;
    try {
      const hello = await messageOfType(host, "hello");
      assert.equal(hello.self.id, instance);
      assert.equal(hello.self.name, "This device (Host)");
      assert.equal((await state()).code, code);
      const address = Object.values(networkInterfaces()).flat().find((row) => row?.family === "IPv4" && !row.internal);
      if (address) await event(new WebSocket(url.replace("127.0.0.1", address.address), ["nearshare.host.v1", admin]), "error");
      await request("/api/admin/settings", { token: admin, body: { approval: false } });
      const joined = await request("/api/pair", { body: { code, deviceId: "test-peer", name: "Peer" } });
      assert.equal(joined.status, 200);
      const { token } = await joined.json();
      await event(new WebSocket(url, ["nearshare.host.v1", token]), "error");
      client = new WebSocket(url, ["nearshare.v1", token]);
      assert.ok((await messageOfType(client, "hello")).devices.some(({ id }) => id === instance));
      const note = messageOfType(client, "new-note");
      host.send(JSON.stringify({ type: "send-note", text: "Local host note", targetId: "test-peer" }));
      assert.equal((await note).sender.id, instance);
      const reply = messageOfType(host, "new-note");
      client.send(JSON.stringify({ type: "send-note", text: "Peer note", targetId: instance }));
      assert.equal((await reply).text, "Peer note");

      async function sendFile(auth, senderId, targetId, receivingSocket) {
        const name = senderId + ".txt";
        const bytes = Buffer.from(name);
        const started = await request("/api/upload/session/start", {
          token: auth, body: { senderId, senderName: senderId, targetId, files: [{ name, relativePath: name, size: bytes.length }] },
        });
        assert.equal(started.status, 200);
        const { uploadId } = await started.json();
        const path = "/api/upload/session/" + uploadId;
        const chunk = await fetch(base + path + "/chunk?fileIndex=0&chunkIndex=0", {
          method: "PUT", headers: { Authorization: "Bearer " + auth, "Content-Type": "application/octet-stream" }, body: bytes,
        });
        assert.equal(chunk.status, 200);
        const received = messageOfType(receivingSocket, "files-received");
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        assert.equal((await request(path + "/complete", { token: auth, body: { sha256s: [sha256] } })).status, 200);
        const { upload } = await received;
        assert.equal(upload.senderId, senderId);
        assert.equal(upload.targetId, targetId);
        assert.equal(upload.files[0].sha256, sha256);
      }
      await sendFile(admin, instance, "test-peer", client);
      await sendFile(token, "test-peer", instance, host);
    } finally {
      host.close();
      client?.close();
    }
  });
});

test("the host dashboard can recover its interrupted upload after a restart", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async (first) => {
    const firstHost = await first.state();
    const partSize = 64 * 1024;
    const bytes = Buffer.alloc(partSize + 7, 97);
    const body = {
      senderId: firstHost.instance,
      targetId: "test-receiver",
      preferredChunkSize: partSize,
      files: [{ name: "resume.bin", relativePath: "nested/resume.bin", size: bytes.length }],
    };
    const startPath = "/api/upload/session/start";
    const begun = await first.request(startPath, { token: first.admin, body });
    assert.equal(begun.status, 200);
    const { uploadId, chunkSize } = await begun.json();
    assert.equal(chunkSize, partSize);
    const uploadPath = "/api/upload/session/" + uploadId;
    const sendChunk = (server, chunkIndex) => fetch(`${server.base}${uploadPath}/chunk?fileIndex=0&chunkIndex=${chunkIndex}`, {
      method: "PUT",
      headers: { Authorization: "Bearer " + server.admin, "Content-Type": "application/octet-stream" },
      body: bytes.subarray(chunkIndex * partSize, (chunkIndex + 1) * partSize),
    });
    assert.equal((await sendChunk(first, 0)).status, 200);

    const second = await first.restart();
    const newHost = await second.state();
    assert.notEqual(newHost.instance, firstHost.instance);
    const retry = { ...body, senderId: newHost.instance, resumeUploadId: uploadId, recover: true };
    assert.equal((await second.request(startPath, { body: retry })).status, 401);
    await second.request("/api/admin/settings", { token: second.admin, body: { approval: false } });
    const { token } = await (await second.request("/api/pair", {
      body: { code: newHost.code, deviceId: "test-receiver", name: "Peer" },
    })).json();
    assert.equal((await second.request(uploadPath, { token })).status, 403);
    assert.equal((await second.request(startPath, { token, body: retry })).status, 409);
    const resumed = await second.request(startPath, { token: second.admin, body: retry });
    assert.equal(resumed.status, 200);
    const session = await resumed.json();
    assert.equal(session.uploadId, uploadId);
    assert.equal(session.resumed, true);
    assert.deepEqual(session.files[0].uploadedChunks, [0]);
    assert.equal((await sendChunk(second, 1)).status, 200);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const finished = await second.request(uploadPath + "/complete", { token: second.admin, body: { sha256s: [sha256] } });
    assert.equal(finished.status, 200);
    const { upload } = await finished.json();
    assert.equal(upload.senderId, newHost.instance);
    assert.equal(upload.senderRole, "host");
    assert.equal(upload.verified, true);
    const { uploads } = await (await second.request("/api/history", { token })).json();
    assert.equal(uploads.find((entry) => entry.uploadId === uploadId)?.files[0].sha256, sha256);

    const third = await second.restart();
    const { uploads: history } = await (await third.request("/api/history", { token: third.admin })).json();
    assert.equal(history.find((entry) => entry.uploadId === uploadId)?.senderRole, "host");
  });
});

test("restored legacy inbox history returns the newest transfers first", async () => {
  await fixture({}, async (first) => {
    const { inbox } = await first.state();
    const uploadIds = [];
    for (let index = 0; index < 202; index += 1) {
      const uploadId = `legacy-${index}`;
      const folder = join(inbox, uploadId);
      const updatedAt = new Date(Date.UTC(2025, 0, 1) + index * 1000).toISOString();
      await mkdir(folder);
      await writeFile(join(folder, "sample.txt"), "x");
      await writeFile(join(folder, ".session.json"), JSON.stringify({
        uploadId, status: "completed", senderId: "legacy-device", senderName: "Legacy device", updatedAt,
        files: [{ originalName: "sample.txt", relativePath: "sample.txt", bytes: 1 }],
      }));
      uploadIds.push(uploadId);
    }

    const restarted = await first.restart();
    const response = await restarted.request("/api/history", { token: restarted.admin });
    assert.equal(response.status, 200);
    const { uploads } = await response.json();
    assert.deepEqual(uploads.map(({ uploadId }) => uploadId), uploadIds.slice(-200).reverse());
    assert.ok(uploads.every(({ restored }) => restored === true));
  });
});

test("a legacy default-inbox upload resumes with the intact chunks when the client explicitly selects the host", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async (first) => {
    const { inbox } = await first.state();
    const uploadId = "legacy-inbox-transfer";
    const folder = join(inbox, uploadId);
    const chunks = join(folder, ".chunks", "f-0");
    const chunkSize = 64 * 1024;
    const original = Buffer.alloc(3 * chunkSize + 17, 123);
    const file = { originalName: "legacy.bin", relativePath: "nested/legacy.bin", bytes: original.length,
      mimeType: "application/octet-stream", totalChunks: 4, uploadedChunks: [0, 1, 2] };
    await mkdir(chunks, { recursive: true });
    await writeFile(join(chunks, "c-0.part"), original.subarray(0, chunkSize));
    await writeFile(join(chunks, "c-2.part"), original.subarray(0, chunkSize - 1));
    await writeFile(join(folder, ".session.json"), JSON.stringify({
      uploadId, chunkSize, status: "active", senderId: "legacy-device", targetId: "", files: [file],
    }));

    const restarted = await first.restart();
    const host = await restarted.state();
    assert.equal((await restarted.request("/api/admin/settings", { token: restarted.admin, body: { approval: false } })).status, 200);
    const joined = await restarted.request("/api/pair", { body: { code: host.code, deviceId: "returning-device" } });
    assert.equal(joined.status, 200);
    const { token } = await joined.json();
    const body = { targetId: host.instance, resumeUploadId: uploadId, recover: true,
      files: [{ name: file.originalName, relativePath: file.relativePath, size: file.bytes, type: file.mimeType }] };
    const resumed = await restarted.request("/api/upload/session/start", { token, body });
    assert.equal(resumed.status, 200);
    const result = await resumed.json();
    assert.equal(result.uploadId, uploadId);
    assert.equal(result.resumed, true);
    assert.deepEqual(result.files[0].uploadedChunks, [0]);
    const uploadPath = "/api/upload/session/" + uploadId;
    for (const index of [1, 2, 3]) {
      const chunk = await fetch(restarted.base + uploadPath + `/chunk?fileIndex=0&chunkIndex=${index}`, {
        method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
        body: original.subarray(chunkSize * index, chunkSize * (index + 1)),
      });
      assert.equal(chunk.status, 200);
      assert.equal((await chunk.json()).alreadyHad, false);
    }
    const sha256 = createHash("sha256").update(original).digest("hex");
    const completed = await restarted.request(uploadPath + "/complete", { token, body: { sha256s: [sha256] } });
    assert.equal(completed.status, 200);
    const { upload } = await completed.json();
    assert.equal(upload.targetRole, "host");
    assert.equal(upload.files[0].sha256, sha256);
  });
});

test("host and client boundaries, single use QR code, approval and revocation", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ base, admin, request, state }) => {
    assert.equal((await request("/host")).headers.get("location"), "/");
    assert.equal((await request("/host.html")).headers.get("location"), "/");
    assert.equal((await request("/api/history")).status, 401);
    assert.equal((await request("/api/admin/state")).status, 403);
    assert.equal((await request("/api/qr")).status, 403);
    assert.equal("pairingCode" in await (await request("/api/info")).json(), false);
    const naked = new WebSocket(base.replace("http", "ws") + "/events");
    await event(naked, "error");
    const host = await state();
    assert.equal(host.approval, true);
    assert.equal((await request("/api/admin/state", { token: admin, browserOrigin: base })).status, 200);
    assert.equal((await request("/api/admin/state", { token: admin, browserOrigin: "https://other.invalid" })).status, 403);
    const self = await request("/api/pair", { body: { code: host.code, deviceId: host.instance } });
    assert.equal(self.status, 403);
    assert.match((await self.json()).error, /This device is the host/);
    const qr = await (await request("/api/qr", { token: admin })).json();
    assert.equal(new URL(qr.url).pathname, "/join");
    const qrCode = new URLSearchParams(new URL(qr.url).hash.slice(1)).get("code");
    assert.equal(qrCode, host.code);

    const address = Object.values(networkInterfaces()).flat().find((row) => row?.family === "IPv4" && !row.internal);
    if (address) {
      const lan = `http://${address.address}:${new URL(base).port}`;
      assert.equal((await request("/", { origin: lan })).headers.get("location"), "/join");
      assert.equal((await request("/index.html", { origin: lan })).headers.get("location"), "/join");
      assert.equal((await request("/host", { origin: lan })).headers.get("location"), "/join");
      assert.equal((await request("/api/admin/state", { origin: lan, token: admin })).status, 403);
    }
    const body = { code: qrCode, deviceId: "test-client", name: "Test client" };
    const pending = await request("/api/pair", { body });
    assert.equal(pending.status, 202);
    const { pending: id } = await pending.json();
    assert.equal((await request("/api/pair", { body })).status, 401);
    assert.equal((await request("/api/pair/claim", { body: { pending: id } })).status, 202);
    assert.equal((await request("/api/admin/pending/" + id, { token: admin, body: { allow: true } })).status, 200);
    const grant = await (await request("/api/pair/claim", { body: { pending: id } })).json();
    assert.equal(grant.role, "client");
    assert.deepEqual(grant.scopes, ["send", "receive", "notes", "clipboard"]);
    assert.equal((await request("/api/pair/claim", { body: { pending: id } })).status, 404);
    const token = grant.token;
    for (const [path, method, body] of [
      ["/api/admin/state", "GET"],
      ["/api/admin/logs", "GET"],
      ["/api/diagnostics", "GET"],
      ["/api/qr", "GET"],
      ["/api/admin/code", "POST"],
      ["/api/admin/settings", "POST", { approval: false }],
      ["/api/admin/pending/" + id, "POST", { allow: false }],
      ["/api/admin/devices/test-client", "DELETE"],
    ]) {
      assert.equal((await request(path, { token, method, body })).status, 403, path);
    }
    assert.equal((await request("/api/history", { token })).status, 200);
    assert.equal((await request("/api/unlisted-operation", { token })).status, 403);
    const socket = new WebSocket(base.replace("http", "ws") + "/events", ["nearshare.v1", token]);
    assert.equal(JSON.parse((await event(socket, "message"))[0].data).type, "hello");
    const replaced = event(socket, "close");
    const replacement = new WebSocket(socket.url, ["nearshare.v1", token]);
    assert.equal(JSON.parse((await event(replacement, "message"))[0].data).type, "hello");
    const [replacementNotice] = await replaced;
    assert.equal(replacementNotice.code, socketReplacedCode);
    assert.equal(replacementNotice.reason, socketReplacedReason);
    assert.equal((await request("/api/client/session", { token })).status, 200);
    const closed = event(replacement, "close");
    assert.equal((await request("/api/admin/devices/test-client", { token: admin, method: "DELETE" })).status, 200);
    assert.equal((await closed)[0].code, 1008);
    assert.equal((await request("/api/history", { token })).status, 401);
    const { entries } = await (await request("/api/admin/logs", { token: admin })).json();
    const events = entries.map(({ event }) => event);
    for (const action of ["self-pair-rejected", "join-pending", "join-rejected", "join-approved", "device-revoked"]) {
      assert.ok(events.includes(action), `Missing ${action} in the audit`);
    }
  });
});

test("production blocks self-joins even with the development switch set", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "production" }, async ({ request, state }) => {
    const response = await request("/api/pair", { body: { code: (await state()).code } });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /This device is the host/);
  });
});

test("denying a join issues no token and disabling approval still requires a fresh code", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ admin, request, state }) => {
    const { code, approval } = await state();
    assert.equal(approval, true);
    const pending = await request("/api/pair", { body: { code, deviceId: "denied-client" } });
    assert.equal(pending.status, 202);
    const { pending: id } = await pending.json();

    const decision = (allow) => request("/api/admin/pending/" + id, { token: admin, body: { allow } });
    assert.equal((await decision(false)).status, 200);
    assert.equal((await decision(true)).status, 404);
    const claim = await request("/api/pair/claim", { body: { pending: id } });
    assert.equal(claim.status, 403);
    const denied = await claim.json();
    assert.match(denied.error, /denied/);
    assert.equal(denied.token, undefined);
    assert.deepEqual((await state()).devices, []);

    assert.equal((await request("/api/admin/settings", { token: admin, body: { approval: false } })).status, 200);
    const trusted = await state();
    assert.equal(trusted.approval, false);
    assert.notEqual(trusted.code, code);
    assert.equal((await request("/api/pair", { body: { code, deviceId: "trusted-client" } })).status, 401);
    await delay(350);
    const accepted = await request("/api/pair", { body: { code: trusted.code, deviceId: "trusted-client" } });
    assert.equal(accepted.status, 200);
    const grant = await accepted.json();
    assert.equal(grant.role, "client");
    assert.equal((await request("/api/history", { token: grant.token })).status, 200);
    assert.deepEqual((await state()).pending, []);
    const { entries } = await (await request("/api/admin/logs", { token: admin })).json();
    assert.ok(entries.some(({ event, deviceId }) => event === "join-denied" && deviceId === "denied-client"));
  });
});

test("host approval and Private mode survive restart while invitations remain ephemeral", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test", NEARSHARE_REQUIRE_PRIVATE: "", NEARSHARE_TEST_PRIVATE_PAIRING: "" }, async (first) => {
    const defaults = await first.state();
    assert.equal(defaults.approval, true);
    assert.equal(defaults.privatePairing, false);
    const settingsFile = join(defaults.inbox, ".nearshare-host-preferences.json");
    const updateSettings = () => first.request("/api/admin/settings", { token: first.admin, body: { approval: false, privatePairing: true } });
    await mkdir(settingsFile);
    try {
      assert.equal((await updateSettings()).status, 500);
      const unchanged = await first.state();
      assert.equal(unchanged.approval, true);
      assert.equal(unchanged.privatePairing, false);
      assert.equal(unchanged.code, defaults.code);
    } finally {
      await rmdir(settingsFile);
    }
    const update = await updateSettings();
    assert.equal(update.status, 200);
    const saved = await readFile(settingsFile, "utf8");
    assert.deepEqual(JSON.parse(saved), { approval: false, privatePairing: true });

    const second = await first.restart();
    const restored = await second.state();
    assert.notEqual(restored.instance, defaults.instance);
    assert.equal(restored.approval, false);
    assert.equal(restored.privatePairing, true);
    assert.deepEqual(restored.devices, []);
    assert.equal((await second.request("/api/admin/state", { token: first.admin })).status, 403);
    assert.equal((await second.request("/api/pair", { body: { code: restored.code, deviceId: "test-client" } })).status, 426);
    const qr = await (await second.request("/api/qr", { token: second.admin })).json();
    assert.equal(new URLSearchParams(new URL(qr.url).hash.slice(1)).get("private"), "1");

    assert.equal((await second.request("/api/admin/settings", { token: second.admin, body: { approval: true, privatePairing: false } })).status, 200);
    const third = await second.restart();
    const reset = await third.state();
    assert.equal(reset.approval, true);
    assert.equal(reset.privatePairing, false);
  });
});

test("expired invitation, exponential backoff and per-IP lockout", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test", NEARSHARE_PAIRING_FAILURES: "2", NEARSHARE_PAIRING_TTL_MS: "250" }, async ({ request, state }) => {
    const code = (await state()).code;
    await delay(275);
    assert.equal((await request("/api/pair", { body: { code } })).status, 401);
    assert.equal((await request("/api/pair", { body: { code } })).status, 429);
    await delay(350);
    const wrong = code === "000000" ? "111111" : "000000";
    assert.equal((await request("/api/pair", { body: { code: wrong } })).status, 401);
    const locked = await request("/api/pair", { body: { code: (await state()).code } });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get("retry-after")) >= 29);
  });
});

test("Private code exchange shares no code or bearer and preserves approval and one-time use", async () => {
  await fixture({
    NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test", NEARSHARE_TEST_PRIVATE_PAIRING: "1",
  }, async ({ base, admin, request, state }) => {
    const { code, privatePairing } = await state();
    assert.equal(privatePairing, true);
    assert.equal((await (await request("/api/info")).json()).privatePairing, true);
    const qr = await (await request("/api/qr", { token: admin })).json();
    const invitation = new URLSearchParams(new URL(qr.url).hash.slice(1));
    assert.equal(invitation.get("code"), code);
    assert.equal(invitation.get("private"), "1");
    assert.equal((await request("/api/pair", { body: { code } })).status, 426);

    const wrongCode = code === "000000" ? "111111" : "000000";
    const bad = await startPrivatePairing(wrongCode);
    const badResponse = await request("/api/pair/private/start", { body: { startLoginRequest: bad.startLoginRequest } });
    assert.equal(badResponse.status, 200);
    const badChallenge = await badResponse.json();
    assert.equal((await request("/api/pair/private/start", { body: { startLoginRequest: bad.startLoginRequest } })).status, 429);
    assert.equal(bad.finish(badChallenge.invitationId, badChallenge.loginResponse), null);
    await delay(330);

    const client = await startPrivatePairing(code);
    const begun = await (await request("/api/pair/private/start", {
      body: { deviceId: "private-client", name: "Private client", startLoginRequest: client.startLoginRequest },
    })).json();
    const established = client.finish(begun.invitationId, begun.loginResponse);
    assert.ok(established);
    const { sessionKey, finishLoginRequest } = established;
    const finish = () => request("/api/pair/private/finish", {
      body: { challengeId: begun.challengeId, finishLoginRequest },
    });
    const finished = await finish();
    assert.equal(finished.status, 202);
    const envelope = await finished.json();
    assert.equal(envelope.pending, undefined);
    assert.equal(envelope.token, undefined);
    const { pending } = openPairingReply(sessionKey, begun.challengeId, envelope.protected);
    assert.equal((await finish()).status, 401);
    assert.notEqual((await state()).code, code);

    const claim = (proof) => request("/api/pair/claim", { body: { pending, proof } });
    assert.equal((await claim()).status, 403);
    assert.equal((await claim(makeClaimProof(sessionKey, "wrong-request"))).status, 403);
    const proof = makeClaimProof(sessionKey, pending);
    assert.equal((await claim(proof)).status, 202);
    assert.equal((await request("/api/admin/pending/" + pending, { token: admin, body: { allow: true } })).status, 200);
    const approval = await claim(proof);
    assert.equal(approval.status, 200);
    const grant = await approval.json();
    assert.equal(grant.token, undefined);
    const { token, role } = openPairingReply(sessionKey, pending, grant.protected);
    assert.equal(role, "client");
    assert.equal((await claim(proof)).status, 200);
    assert.equal((await request("/api/admin/settings", { token: admin, body: { privatePairing: false } })).status, 409);
    assert.equal((await request("/api/admin/state", { token })).status, 403);
    assert.equal((await request("/api/history", { token })).status, 401);
    const history = await privateFetch(base + "/api/history", {}, { token, sessionKey });
    assert.equal(history.status, 200);
    assert.deepEqual(await history.json(), { uploads: [] });
    const echo = Buffer.from("A small diagnostic record");
    const checked = await privateFetch(base + "/api/diagnostics/transfer", {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: echo,
    }, { token, sessionKey });
    assert.deepEqual(Buffer.from(await checked.arrayBuffer()), echo);
    const { proof: requestProof } = protectHttpRequest(sessionKey, { method: "GET", target: "/api/history", bodyType: "" });
    const headers = { Authorization: "Bearer " + token, [privateProofHeader]: requestProof };
    const substitutedPath = await fetch(base + "/api/client/session", { headers });
    assert.equal(substitutedPath.status, 401);
    const accepted = await fetch(base + "/api/history", { headers });
    assert.equal(accepted.status, 200);
    assert.equal(Buffer.from(await accepted.arrayBuffer()).includes('"uploads"'), false);
    assert.equal((await fetch(base + "/api/history", { headers })).status, 401);
    const naked = new WebSocket(base.replace("http", "ws") + "/events", ["nearshare.v1", token]);
    await event(naked, "error");
    const socketUrl = base.replace("http", "ws") + "/events";
    const socketProof = privateSocketProof(sessionKey, socketUrl);
    const protocols = [privateSocketProtocol, token, socketProof];
    const socket = new WebSocket(socketUrl, protocols);
    socket.binaryType = "arraybuffer";
    const socketCodec = createPrivateSocketCodec(sessionKey, socketProof, false);
    assert.equal(socketCodec.decode(new Uint8Array((await event(socket, "message"))[0].data)).type, "hello");
    const reusedSocket = new WebSocket(socketUrl, protocols);
    await event(reusedSocket, "error");
    const pong = event(socket, "message");
    socket.send(socketCodec.encode({ type: "ping" }));
    assert.equal(socketCodec.decode(new Uint8Array((await pong)[0].data)).type, "pong");
    const closed = event(socket, "close");
    assert.equal((await request("/api/admin/devices/private-client", { token: admin, method: "DELETE" })).status, 200);
    assert.equal((await closed)[0].code, 1008);
    assert.equal((await claim(proof)).status, 404);
    const revokedProof = protectHttpRequest(sessionKey, { method: "GET", target: "/api/history", bodyType: "" }).proof;
    assert.equal((await fetch(base + "/api/history", { headers: { ...headers, [privateProofHeader]: revokedProof } })).status, 401);
    await assert.rejects(
      privateFetch(base + "/api/client/session", {}, { token, sessionKey }),
      (error) => error instanceof UnverifiedPrivateResponse && error.status === 401,
    );
    assert.equal((await request("/api/admin/settings", { token: admin, body: { privatePairing: false } })).status, 200);
  });
});

test("Private invitations expire and the production self-pairing guard still applies", async () => {
  const client = await startPrivatePairing("123456");
  const body = { startLoginRequest: client.startLoginRequest };
  await fixture({ NODE_ENV: "production", NEARSHARE_REQUIRE_PRIVATE: "1", NEARSHARE_DEV_ALLOW_SELF_PAIR: "1" }, async ({ request }) => {
    assert.equal((await request("/api/pair/private/start", { body })).status, 403);
  });
  await fixture({
    NODE_ENV: "test", NEARSHARE_TEST_PRIVATE_PAIRING: "1", NEARSHARE_DEV_ALLOW_SELF_PAIR: "1",
    NEARSHARE_PAIRING_TTL_MS: "150",
  }, async ({ request }) => {
    await delay(180);
    assert.equal((await request("/api/pair/private/start", { body })).status, 401);
  });
});


test("Direct requires both capabilities, serves only the recipient before completion and keeps inbox edits across restart",async()=>{
  await fixture({NEARSHARE_DEV_ALLOW_SELF_PAIR:"1",NODE_ENV:"test"},async({base,admin,request,state,restart})=>{
    await request("/api/admin/settings",{token:admin,body:{approval:false}});
    const url=base.replace("http","ws")+"/events";
    const host=new WebSocket(url,["nearshare.host.v1",admin]);
    await messageOfType(host,"hello");
    async function ready(socket){
      const ack=messageOfType(socket,"direct-ready");
      socket.send(JSON.stringify({type:"direct-ready",version:1}));
      await ack;
    }
    const pair=async deviceId=>{
      const {code}=await state();
      return (await request("/api/pair",{body:{code,deviceId}})).json();
    };
    const {token}=await pair("receiver");
    const client=new WebSocket(url,["nearshare.v1",token]);
    await messageOfType(client,"hello");
    await ready(host);
    const block=Buffer.alloc(65536,42);
    const hash=createHash("sha256").update(block).update(block).digest("hex");
    const start=async()=> (await request("/api/upload/session/start",{token:admin,body:{
      direct:true,targetId:"receiver",preferredChunkSize:block.length,files:[{name:"one.bin",size:block.length*2}]
    }})).json();
    assert.equal((await start()).direct,false);
    await ready(client);
    const offered=messageOfType(client,"direct-offer");
    const {uploadId,direct}=await start();
    assert.equal(direct,true);
    assert.equal((await offered).uploadId,uploadId);
    const path="/api/upload/session/"+uploadId;
    const get=(chunkIndex,auth=token)=>request("/api/direct/read",{token:auth,body:{uploadId,fileIndex:0,chunkIndex}});
    const put=async index=>{
      const response=await fetch(base+path+"/chunk?fileIndex=0&chunkIndex="+index,{
        method:"PUT",headers:{Authorization:"Bearer "+admin,"Content-Type":"application/octet-stream"},body:block
      });
      assert.ok(response.ok);
    };
    await put(0);
    assert.deepEqual(Buffer.from(await (await get(0)).arrayBuffer()),block);
    assert.equal((await get(1)).status,202);
    assert.equal((await get(0,admin)).status,403);
    assert.equal((await get(0,"")).status,401);
    const {token:other}=await pair("unrelated");
    assert.equal((await get(0,other)).status,403);
    await put(1);
    const complete=sha=>request(path+"/complete",{token:admin,body:{sha256s:[sha]}});
    assert.equal((await complete("0".repeat(64))).status,422);
    assert.equal((await get(0)).status,202);
    await Promise.all([put(1),put(0)]);
    assert.equal((await complete(hash)).status,200);
    assert.deepEqual(Buffer.from(await (await get(1)).arrayBuffer()),block);
    await request("/api/direct/read",{token,body:{uploadId,ack:true}});
    const change=(auth,next)=>request("/api/admin/inbox",{token:auth,body:{op:"move",uploadId,relativePath:"one.bin",next}});
    assert.equal((await change(token,"two.bin")).status,403);
    assert.equal((await change(admin,"../escape.bin")).status,409);
    assert.equal((await change(admin,".session.json")).status,409);
    assert.equal((await change(admin,"sub/two.bin")).status,200);
    client.close();host.close();
    const fresh=await restart();
    const history=async()=> (await fresh.request("/api/history",{token:fresh.admin})).json();
    const file=(await history()).uploads[0].files[0];
    assert.equal(file.relativePath,"sub/two.bin");
    assert.equal(file.sha256,hash);
    assert.equal((await fresh.request("/api/admin/inbox",{token:fresh.admin,body:{op:"trash",uploadId,relativePath:file.relativePath}})).status,200);
    assert.equal((await history()).uploads.length,0);
  });
});
