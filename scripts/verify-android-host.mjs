import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";
import { makeClaimProof, openPairingReply } from "../packages/shared/private-record.mjs";
import { privateFetch } from "../packages/shared/private-fetch.mjs";
import { createPrivateSocketCodec, privateSocketProof, privateSocketProtocol } from "../packages/shared/private-socket.mjs";

const device = process.argv[2];
if (!device) throw Error("Specify the Android test device serial.");
const forwarded = process.argv.includes("--emulator-forward");
const inboxArgument = process.argv.find((argument) => argument.startsWith("--inbox="));
const exportedInbox = inboxArgument?.split("=").at(-1) || "/sdcard/Download/NearShare";
assert.match(exportedInbox, /^\/sdcard\/[a-zA-Z0-9_/-]+$/);
assert.ok(!forwarded || /^emulator-\d+$/.test(device), "The loopback fixture is emulator-only.");
const adb = process.env.NEARSHARE_ADB || (process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools", "adb") : "adb");
const deviceArgs = ["-s", device];
const shell = (...args) => execFileSync(adb, [...deviceArgs, "shell", ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
const pkg = "com.nearshare.mobile";
const run = randomBytes(8).toString("hex");
const location = `files/host-test-${run}`;
const fixture = spawn(adb, [...deviceArgs, "shell", "am", "instrument", "-w", "-e", "class",
  "com.nearshare.mobile.CandidateLanTest#externalTransferFixture", "-e", "fixtureRun", run,
  "-e", "fixturePrivate", "1", "-e", "fixtureForward", forwarded ? "1" : "0",
  pkg + ".test/androidx.test.runner.AndroidJUnitRunner"], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
let state;
let socket;
let forwardPort;
try {
  for (let count = 0; count < 60 && !state && fixture.exitCode === null; count++) {
    try { state = JSON.parse(shell("run-as", pkg, "cat", location + ".json")); } catch { await delay(500); }
  }
  assert.ok(state, "Android LAN host did not start");
  forwardPort = state.port;
  execFileSync(adb, [...deviceArgs, "forward", "--no-rebind", `tcp:${forwardPort}`, `tcp:${state.port}`], { windowsHide: true });
  const adminUrl = `http://127.0.0.1:${state.port}`;
  const base = forwarded ? adminUrl : state.url;
  const requestAdmin = (path, body) => fetch(adminUrl + path, {
    headers: { Authorization: `Bearer ${state.admin}`, "Content-Type": "application/json" },
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
  });
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const adminState = await (await requestAdmin("/api/admin/state")).json();
  assert.equal(adminState.lanUrl, state.url);
  assert.equal((await fetch(base + "/join")).status, 200);
  const pairing = await startPrivatePairing(adminState.code);
  const response = await post("/api/pair/private/start", { deviceId: randomUUID(), name: "Transfer test", startLoginRequest: pairing.startLoginRequest });
  assert.equal(response.status, 200);
  const { challengeId, invitationId, loginResponse } = await response.json();
  const { sessionKey, finishLoginRequest } = pairing.finish(invitationId, loginResponse);
  const joinResponse = await post("/api/pair/private/finish", { challengeId, finishLoginRequest });
  assert.equal(joinResponse.status, 202);
  const { pending } = openPairingReply(sessionKey, challengeId, (await joinResponse.json()).protected);
  assert.equal((await requestAdmin(`/api/admin/pending/${pending}`, { allow: true })).status, 200);
  const claim = await post("/api/pair/claim", { pending, proof: makeClaimProof(sessionKey, pending) });
  assert.equal(claim.status, 200);
  const { token } = openPairingReply(sessionKey, pending, (await claim.json()).protected);

  const events = base.replace("http:", "ws:") + "/events";
  const proof = privateSocketProof(sessionKey, events);
  const codec = createPrivateSocketCodec(sessionKey, proof, false);
  socket = new WebSocket(events, [privateSocketProtocol, token, proof]);
  socket.binaryType = "arraybuffer";
  const next = () => new Promise((resolve, reject) => {
    const until = setTimeout(() => reject(Error("Timed out waiting for Android WebSocket")), 8000);
    socket.addEventListener("message", (event) => {
      clearTimeout(until);
      try { resolve(codec.decode(new Uint8Array(event.data))); } catch (error) { reject(error); }
    }, { once: true });
  });
  const hello = await next();
  const ack = next();
  socket.send(codec.encode({ type: "direct-ready", version: 1 }));
  assert.equal((await ack).version, 1);
  const request = async (path, method = "GET", body, contentType = "application/json") => {
    const response = await privateFetch(base + path, {
      method, headers: body && { "Content-Type": contentType },
      body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(180_000),
    }, { token, sessionKey });
    if (!response.ok) throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response;
  };
  const block = Buffer.alloc(8 * 1024 * 1024, 83);
  const fileBytes = (process.argv.includes("--small") ? block.length * 2 : 2 * 1024 ** 3) + 17;
  const fileName = `preview6-${run}.bin`;
  const path = `host-check/${fileName}`;
  const start = { direct: true, targetId: hello.host.id, preferredChunkSize: block.length,
    files: [{ name: fileName, relativePath: path, size: fileBytes }] };
  const route = "/api/upload/session";
  if (forwarded) {
    await assert.rejects(request(route + "/start", "POST", {
      ...start, files: [{ ...start.files[0], size: 90 * 1024 ** 3 }],
    }), /507.*space/i);
  }
  const { uploadId, direct, files, chunkSize } = await (await request(route + "/start", "POST", start)).json();
  assert.ok(direct);
  assert.equal(chunkSize, block.length);
  const session = route + "/" + uploadId;
  const chunk = (index) => block.subarray(0, Math.min(block.length, fileBytes - index * block.length));
  const put = (index) => request(session + `/chunk?fileIndex=0&chunkIndex=${index}`, "PUT", chunk(index), "application/octet-stream");
  await Promise.all([put(0), put(1)]);
  const resumed = await (await request(route + "/start", "POST", { ...start, resumeUploadId: uploadId })).json();
  assert.ok(resumed.resumed);
  assert.deepEqual(resumed.files[0].uploadedChunks, [0, 1]);
  if (process.argv.includes("--screen-off")) {
    shell("input", "keyevent", "223");
    await delay(2500);
    assert.match(shell("dumpsys", "power"), /mWakefulness=Asleep|Display Power: state=OFF/);
  }
  const hash = createHash("sha256");
  hash.update(chunk(0)).update(chunk(1));
  const started = performance.now();
  for (let index = 2; index < files[0].totalChunks; index += 3) {
    const batch = Array.from({ length: Math.min(3, files[0].totalChunks - index) }, (_, offset) => index + offset);
    await Promise.all(batch.map(put));
    for (const range of batch) hash.update(chunk(range));
    if (index % 48 === 2 && index > 2) console.log(`Android saved ${Math.min(fileBytes, (index + 3) * block.length)} of ${fileBytes} bytes`);
  }
  const sha256 = hash.digest("hex");
  const { upload } = await (await request(session + "/complete", "POST", { sha256s: [sha256] })).json();
  assert.equal(upload.files[0].sha256, sha256);
  assert.ok(upload.verified && upload.direct);
  const saved = shell("sha256sum", `${exportedInbox}/${path}`);
  assert.equal(saved.split(/\s/)[0], sha256);
  if (process.argv.includes("--screen-off")) assert.match(shell("dumpsys", "power"), /mWakefulness=Asleep|Display Power: state=OFF/);
  console.log(`PASS: Android Private Direct resumed and verified ${fileBytes} bytes in ${Math.round((performance.now() - started) / 1000)} seconds including the selected inbox copy.`);
} finally {
  socket?.close();
  if (process.argv.includes("--screen-off")) {
    try { shell("input", "keyevent", "224"); } catch {}
  }
  try { shell("run-as", pkg, "touch", location + ".stop"); } catch {}
  if (forwardPort !== undefined) {
    try { execFileSync(adb, [...deviceArgs, "forward", "--remove", `tcp:${forwardPort}`], { windowsHide: true }); } catch {}
  }
}
