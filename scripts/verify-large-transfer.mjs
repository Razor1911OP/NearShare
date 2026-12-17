import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, basename, join } from "node:path";
import { once } from "node:events";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";
import { openPairingReply } from "../packages/shared/private-record.mjs";
import { privateFetch } from "../packages/shared/private-fetch.mjs";

const revokeDuringFinalize = process.argv.includes("--revoke-during-finalize");
if (revokeDuringFinalize && process.argv.some(arg => ["--private", "--direct"].includes(arg))) {
  throw new Error("The finalization revocation check observes Turbo's assembled file. Run it without --private or --direct.");
}
const temp = await realpath(tmpdir());
const inbox = await mkdtemp(join(temp, "nearshare-transfer-check-"));
const port = 18787;
const base = `http://127.0.0.1:${port}`;
const bytes = (process.argv.includes("--ten-gib") ? 10 : 2) * 1024 ** 3 + 17;
const direct=process.argv.includes("--direct");
const privateMode = process.argv.includes("--private");
const hostTarget = process.argv.includes("--host-device");
const metadata = {
  direct,
  senderId: randomUUID(),
  preferredChunkSize: 8 * 1024 ** 2,
  files: [{ name: "test.bin", relativePath: "nested/test.bin", size: bytes }],
};
let host;
let token;
let admin;
let sessionKey;
let hostInstance;

async function request(path, options) {
  const headers = new Headers(options?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = sessionKey && token !== admin
    ? await privateFetch(base + path, { ...options, headers }, { token, sessionKey })
    : await fetch(base + path, { ...options, headers });
  assert.equal(response.ok, true, `${path} returned ${response.status}`);
  return response;
}

async function start(senderId = metadata.senderId) {
  const link = join(inbox, `admin-${randomUUID()}.txt`);
  host = spawn(process.execPath, ["packages/host/server.js"], {
    env: {
      ...process.env, PORT: String(port), HOST: "127.0.0.1", NEARSHARE_INBOX: inbox, NEARSHARE_ADMIN_LINK_FILE: link,
      LOG_LEVEL: "warn", NODE_ENV: "test", NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", NEARSHARE_TEST_PRIVATE_PAIRING: privateMode ? "1" : "",
    },
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  let startupError;
  host.once("error", (error) => { startupError = error; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (startupError) throw startupError;
    if (host.exitCode !== null) throw new Error("Test host exited before startup.");
    try {
      admin = new URLSearchParams(new URL(await readFile(link, "utf8")).hash.slice(1)).get("admin");
      token = admin;
      await request("/api/admin/settings", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approval: false }),
      });
      token = await pair(senderId);
      if(direct){await negotiate(true);await negotiate(false);}
      return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Test host did not start.");
}

async function negotiate(isHost){
  const {privateSocketProof,privateSocketProtocol,createPrivateSocketCodec}=await import("../packages/shared/private-socket.mjs");
  const url=base.replace("http:","ws:")+"/events";
  const proof=!isHost && privateMode?privateSocketProof(sessionKey,url):null;
  const codec=proof?createPrivateSocketCodec(sessionKey,proof,false):null;
  const socket=new WebSocket(url,isHost?["nearshare.host.v1",admin]:proof?[privateSocketProtocol,token,proof]:["nearshare.v1",token]);
  socket.binaryType="arraybuffer";
  const ready=new Promise(resolve=>{
    socket.onmessage=e=>{
      const m=codec?codec.decode(new Uint8Array(e.data)):JSON.parse(e.data);
      if(m.type==="direct-ready")resolve();
    };
  });
  await once(socket,"open");
  const msg={type:"direct-ready",version:1};
  socket.send(codec?codec.encode(msg):JSON.stringify(msg));
  await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error("No direct capability")),5000))]);
}

async function pair(deviceId) {
  const { code, instance } = await (await fetch(base + "/api/admin/state", { headers: { Authorization: `Bearer ${admin}` } })).json();
  hostInstance = instance;
  if (privateMode) {
    const post = async (path, body) => {
      const response = await fetch(base + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      assert.equal(response.ok, true, `${path} returned ${response.status}`);
      return response.json();
    };
    const client = await startPrivatePairing(code);
    const challenge = await post("/api/pair/private/start", { startLoginRequest: client.startLoginRequest, deviceId });
    const result = client.finish(challenge.invitationId, challenge.loginResponse);
    assert.ok(result);
    const reply = await post("/api/pair/private/finish", {
      challengeId: challenge.challengeId, finishLoginRequest: result.finishLoginRequest,
    });
    const grant = openPairingReply(result.sessionKey, challenge.challengeId, reply.protected);
    assert.ok(grant.token);
    sessionKey = result.sessionKey;
    return grant.token;
  }
  const result = await (await request("/api/pair", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, deviceId }),
  })).json();
  assert.ok(result.token);
  return result.token;
}

async function stop() {
  if (!host?.pid || host.exitCode !== null || host.signalCode !== null) return;
  const exit = once(host, "exit");
  host.kill();
  await exit;
}

async function session(body) {
  return (await request("/api/upload/session/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(hostTarget ? { ...body, targetId: hostInstance } : body),
  })).json();
}

console.log("Isolated test inbox:", inbox);
try {
  await start();
  const { uploadId, chunkSize, files, direct:negotiated } = await session(metadata);
  assert.equal(Boolean(negotiated),direct);
  assert.equal(chunkSize, metadata.preferredChunkSize);
  const endpoint = `/api/upload/session/${uploadId}`;
  const expected = createHash("sha256");
  const block = Buffer.alloc(chunkSize, 37);
  const total = files[0].totalChunks;

  async function put(index) {
    const data = block.subarray(0, Math.min(chunkSize, bytes - index * chunkSize));
    await request(`${endpoint}/chunk?fileIndex=0&chunkIndex=${index}`, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: data,
    });
  }

  await Promise.all([put(0), put(1), put(2), put(3), put(0)]);
  const originalHostInstance = hostInstance;
  await stop();
  await start();
  assert.notEqual(hostInstance, originalHostInstance);
  const resumed = await session({ ...metadata, preferredChunkSize: 2 * 1024 ** 2, resumeUploadId: uploadId });
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.chunkSize, chunkSize);
  assert.deepEqual(resumed.files[0].uploadedChunks, [0, 1, 2, 3]);
  const otherSender = randomUUID();
  token = await pair(otherSender);
  if(direct)await negotiate(false);
  const recovered = await session({ ...metadata, senderId: otherSender, resumeUploadId: uploadId, recover: true });
  assert.equal(recovered.uploadId, uploadId);
  assert.deepEqual(recovered.files[0].uploadedChunks, [0, 1, 2, 3]);
  for (let index = 4; index < total; index += 4) {
    await Promise.all(Array.from({ length: Math.min(4, total - index) }, (_, offset) => put(index + offset)));
  }
  for (let index = 0; index < total; index++) {
    expected.update(block.subarray(0, Math.min(chunkSize, bytes - index * chunkSize)));
  }
  const digest = expected.digest("hex");
  const finalize = {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sha256s: [digest] }),
  };
  if (revokeDuringFinalize) {
    const folder = (await readdir(inbox, { withFileTypes: true }))
      .find(entry => entry.isDirectory() && entry.name.endsWith(uploadId.slice(0, 8)));
    assert.ok(folder);
    const destination = join(inbox, folder.name, "nested", "test.bin");
    const completion = fetch(base + endpoint + "/complete", {
      ...finalize, headers: { ...finalize.headers, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    let started = false;
    for (let attempt = 0; attempt < 500 && !started; attempt++) {
      const file = await stat(destination).catch(() => null);
      started = Boolean(file && file.size > 0 && file.size < bytes);
      if (!started) await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.ok(started, "Host started assembling the file");
    const removal = await fetch(base + "/api/admin/devices/" + encodeURIComponent(otherSender), {
      method: "DELETE", headers: { Authorization: `Bearer ${admin}` },
    });
    assert.equal(removal.status, 200);
    assert.equal((await completion).status, 401);
    token = await pair(otherSender);
    const retry = await session({ ...metadata, resumeUploadId: uploadId });
    assert.equal(retry.uploadId, uploadId);
    assert.equal(retry.files[0].uploadedChunks.length, total);
    console.log("PASS: revocation stopped Turbo finalization and re-pairing recovered every acknowledged chunk");
  }
  const { upload } = await (await request(endpoint + "/complete", finalize)).json();
  assert.equal(upload.files[0].sha256, digest);
  assert.equal(upload.verified, true);
  assert.equal(Boolean(upload.direct),direct);
  assert.equal(upload.targetRole, "host");
  if (hostTarget) assert.equal(upload.targetId, hostInstance);

  // A fresh host must restore history and stream the completed file from disk.
  await stop();
  await start(otherSender);
  const { uploads } = await (await request("/api/history")).json();
  assert.equal(uploads.find((entry) => entry.uploadId === uploadId)?.verified, true);
  assert.equal(uploads.find((entry) => entry.uploadId === uploadId)?.targetRole, "host");
  const fetchDownload = () => privateMode
    ? request("/api/client/private-download", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId, relativePath: "nested/test.bin" }),
    })
    : request(`/api/download/${uploadId}/${encodeURIComponent("nested/test.bin")}`);
  const file = await fetchDownload();
  const received = createHash("sha256");
  let size = 0;
  for await (const part of file.body) {
    size += part.byteLength;
    received.update(part);
  }
  assert.equal(size, bytes);
  assert.equal(received.digest("hex"), digest);
  {
    let ticketPath;
    if (!privateMode) {
      const ticket = await request("/api/download-ticket", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId, relativePath: "nested/test.bin" }),
      });
      ticketPath = (await ticket.json()).path;
    }
    const response = ticketPath ? await fetch(base + ticketPath) : await fetchDownload();
    assert.equal(response.status, 200);
    const interrupted = response.body.getReader();
    try {
      const first = await interrupted.read();
      assert.equal(first.done, false);
      assert.ok(first.value.byteLength > 0);
      if (privateMode) assert.equal(first.value.byteLength, chunkSize);
      const removal = await fetch(base + "/api/admin/devices/" + encodeURIComponent(otherSender), {
        method: "DELETE", headers: { Authorization: `Bearer ${admin}` },
      });
      assert.equal(removal.status, 200);
      await assert.rejects(async () => {
        while (!(await interrupted.read()).done) { /* Drain records already in flight. */ }
      });
      if (ticketPath) assert.equal((await fetch(base + ticketPath)).status, 401);
      console.log(`PASS: revocation interrupted the in-flight ${privateMode ? "Private" : "ticketed Turbo"} download`);
    } finally {
      await interrupted.cancel().catch(() => {});
      interrupted.releaseLock();
    }
  }
  console.log(`PASS: ${privateMode ? "Private HTTP, " : ""}${hostTarget ? "explicit host recipient, " : ""}resumed after restart, assembled, restored history, downloaded and verified ${size} bytes`);
} finally {
  await stop();
  const resolved = await realpath(inbox);
  if (dirname(resolved) === temp && basename(resolved).startsWith("nearshare-transfer-check-")) {
    await rm(resolved, { recursive: true });
  }
}
