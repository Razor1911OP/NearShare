import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, realpath } from "node:fs/promises";
import { tmpdir, networkInterfaces } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:net";
import test from "node:test";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";
import { makeClaimProof, openPairingReply } from "../packages/shared/private-record.mjs";
import { privateFetch } from "../packages/shared/private-fetch.mjs";
import { privateProofHeader, protectHttpRequest } from "../packages/shared/private-http.mjs";
import { createPrivateSocketCodec, privateSocketProof, privateSocketProtocol } from "../packages/shared/private-socket.mjs";

async function fixture(env, run) {
  const temp = await realpath(tmpdir());
  const inbox = await mkdtemp(join(temp, "nearshare-role-test-"));
  const info = join(inbox, "admin-link.txt");
  const blocker = createServer().listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const { port } = blocker.address();
  const stopped = once(blocker, "close");
  blocker.close();
  await stopped;
  const child = spawn(process.execPath, ["packages/host/server.js"], {
    env: { ...process.env, PORT: String(port), HOST: "0.0.0.0", NEARSHARE_INBOX: inbox, NEARSHARE_ADMIN_LINK_FILE: info, LOG_LEVEL: "warn", ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    let dashboard;
    for (let i = 0; i < 100 && !dashboard; i++) {
      try { dashboard = new URL(await readFile(info, "utf8")); } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
      if (child.exitCode !== null) throw new Error("Host exited during startup");
    }
    assert.ok(dashboard);
    const base = dashboard.origin.replace("localhost", "127.0.0.1");
    const admin = new URLSearchParams(dashboard.hash.slice(1)).get("admin");
    const request = (route, { token, body, method, origin = base } = {}) => fetch(origin + route, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      redirect: "manual", ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const state = async () => (await request("/api/admin/state", { token: admin })).json();
    await run({ base, admin, request, state });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
    const actual = await realpath(inbox);
    if (dirname(actual) === temp && basename(actual).startsWith("nearshare-role-test-")) await rm(actual, { recursive: true });
  }
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

test("host and client boundaries, single use QR code, approval and revocation", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "test" }, async ({ base, admin, request, state }) => {
    assert.equal((await request("/")).headers.get("location"), "/host");
    assert.equal((await request("/api/history")).status, 401);
    assert.equal((await request("/api/admin/state")).status, 403);
    assert.equal((await request("/api/qr")).status, 403);
    assert.equal("pairingCode" in await (await request("/api/info")).json(), false);
    const naked = new WebSocket(base.replace("http", "ws") + "/events");
    await event(naked, "error");
    const host = await state();
    assert.equal(host.approval, true);
    const qr = await (await request("/api/qr", { token: admin })).json();
    assert.equal(new URL(qr.url).pathname, "/join");
    const qrCode = new URLSearchParams(new URL(qr.url).hash.slice(1)).get("code");
    assert.equal(qrCode, host.code);

    const address = Object.values(networkInterfaces()).flat().find((row) => row?.family === "IPv4" && !row.internal);
    if (address) {
      const lan = `http://${address.address}:${new URL(base).port}`;
      assert.equal((await request("/", { origin: lan })).headers.get("location"), "/join");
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
    assert.equal((await request("/api/admin/state", { token })).status, 403);
    assert.equal((await request("/api/history", { token })).status, 200);
    assert.equal((await request("/api/unlisted-operation", { token })).status, 403);
    const socket = new WebSocket(base.replace("http", "ws") + "/events", ["nearshare.v1", token]);
    assert.equal(JSON.parse((await event(socket, "message"))[0].data).type, "hello");
    const closed = event(socket, "close");
    assert.equal((await request("/api/admin/devices/test-client", { token: admin, method: "DELETE" })).status, 200);
    assert.equal((await closed)[0].code, 1008);
    assert.equal((await request("/api/history", { token })).status, 401);
  });
});

test("production blocks self-joins even with the development switch set", async () => {
  await fixture({ NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NODE_ENV: "production" }, async ({ request, state }) => {
    const response = await request("/api/pair", { body: { code: (await state()).code } });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /This device is the host/);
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

