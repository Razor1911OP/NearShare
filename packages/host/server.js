import { registerInbox } from "./inbox.mjs";
import { installDirect, stagingPath, writeRange, verifyStaged, restoreStaging } from "./direct.mjs";
import { safePath } from "@nearshare/shared/paths";
import { socketReplacedCode, socketReplacedReason } from "@nearshare/shared/socket";
import { bearer, createPairing, socketToken } from "./pairing.mjs";
import { createPrivatePairing } from "./private-pairing.mjs";
import { authenticatePrivateHttp, consumePrivateProof, registerPrivateHttp } from "./private-http.mjs";
import { privateBodyTypeHeader, privateLengthHeader, privateMetaHeader, privateProofHeader } from "@nearshare/shared/private-http";
import { privateRecordOverhead } from "@nearshare/shared/private-record";
import { createPrivateSocketCodec, privateSocketProtocol } from "@nearshare/shared/private-socket";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { WebSocketServer } from "ws";
import qrcodeTerminal from "qrcode-terminal";
import QRCode from "qrcode";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import net from "node:net";
import dgram from "node:dgram";
import { execFile } from "node:child_process";
import { DAY, recordBytes, transferProgress } from "./transfer-state.mjs";
import { nameStyles, openDeviceNames } from "./device-names.mjs";
import { openPartialCleanup } from "./partial-cleanup.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = 8787;
const { version: VERSION } = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
const PREFERRED_PORT = Number(process.env.PORT || DEFAULT_PORT);
let PORT = PREFERRED_PORT;
const HOST = process.env.HOST || "0.0.0.0";
const DEVICE_HOST = String(process.env.DEVICE_HOST || "").trim();
// Resolve from the workspace, regardless of the launcher working directory.
const PROJECT_ROOT = path.resolve(__dirname, "../..");
const DIST_DIR = path.resolve(process.env.NEARSHARE_UI_DIR || path.join(PROJECT_ROOT, "packages/ui/out"));
const INBOX_DIR = path.resolve(process.env.NEARSHARE_INBOX || path.join(PROJECT_ROOT, "shared-inbox"));
const HOST_PREFERENCES = path.join(INBOX_DIR, ".nearshare-host-preferences.json");
const MAX_FILE_BYTES = Number.parseInt(
  process.env.MAX_FILE_SIZE_BYTES || String(1024 ** 4),
  10,
);

const serverDeviceId = crypto.randomUUID();
const serverDeviceName =
  process.env.DEVICE_NAME || os.hostname() || "NearShare Host";
const deviceNames = openDeviceNames(path.join(INBOX_DIR, ".nearshare-device-names.json"), {
  reserved: [serverDeviceName, "This device (Host)"],
});
const preferences = await readHostPreferences();
const privatePairing = preferences.privatePairing || process.env.NEARSHARE_REQUIRE_PRIVATE === "1" ||
  (process.env.NODE_ENV === "test" && process.env.NEARSHARE_TEST_PRIVATE_PAIRING === "1")
  ? await createPrivatePairing()
  : null;
const pairing = createPairing(serverDeviceId, (entry) => fastify.log.info(entry, "Pairing audit"), {
  initialApproval: preferences.approval, initialPrivatePairing: privatePairing, nameDevice: deviceNames.identify,
  onGrant(device) { deviceNames.seen(device.id); if (!pairedDevices.has(device.id)) pairedDevices.set(device.id, { ...device, online: false, trusted: true }); },
});
let latestClipboard = null;

async function readHostPreferences() {
  try {
    const saved = JSON.parse(await fs.promises.readFile(HOST_PREFERENCES, "utf8"));
    if (typeof saved?.approval !== "boolean" || typeof saved.privatePairing !== "boolean") {
      throw new Error("Host preferences must contain boolean approval and Private mode settings.");
    }
    return saved;
  } catch (error) {
    if (error.code === "ENOENT") return { approval: true, privatePairing: false };
    throw new Error(`Could not read NearShare host preferences from ${HOST_PREFERENCES}.`, { cause: error });
  }
}

function writeHostPreferences(preferences) {
  const temporary = `${HOST_PREFERENCES}.${crypto.randomUUID()}.tmp`;
  try {
    // Commit this small admin-only update before the next pairing request can run.
    fs.writeFileSync(temporary, JSON.stringify(preferences) + "\n", { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temporary, HOST_PREFERENCES);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
}

// ── Fastify instance ──────────────────────────────────────────────────────────
const fastify = Fastify({
  logger: { level: process.env.LOG_LEVEL || "info" },
  bodyLimit: 8 * 1024 * 1024 + privateRecordOverhead,
});

await fs.promises.mkdir(DIST_DIR, { recursive: true });
await fs.promises.mkdir(INBOX_DIR, { recursive: true });

await fastify.register(multipart, {
  limits: { fileSize: MAX_FILE_BYTES, files: 500, fields: 50 },
});

// Accept binary chunk uploads for resumable transfer engine.
// We parse as Buffer (per chunk) to support any file type safely.
fastify.addContentTypeParser(
  /^(application\/octet-stream|application\/binary|image\/.*|video\/.*|audio\/.*|text\/.*)$/,
  { parseAs: "buffer" },
  (request, body, done) => done(null, body),
);

await fastify.register(fastifyStatic, { root: DIST_DIR, prefix: "/", index: false });
registerPrivateHttp(fastify);

// ── In-memory state ───────────────────────────────────────────────────────────
const pairedDevices = new Map();
deviceNames.prune(() => false);
for (const device of deviceNames.list()) pairedDevices.set(device.id, {
  id: device.id, name: device.name, kind: device.kind, lastSeenAt: new Date(device.lastSeen).toISOString(), trusted: true, online: false,
});
const sockets = new Map();
const uploadHistory = [];
const resumableSessions = new Map();
const partialCleanup = openPartialCleanup(INBOX_DIR, {
  sessions: resumableSessions,
  protectedSession: (session) => session.cleaning || finalizing.has(session.uploadId) ||
    [...chunkWrites.keys()].some((file) => file.startsWith(session.chunksRoot + path.sep)),
  lock(session) {
    if (session.cleaning || finalizing.has(session.uploadId) ||
        [...chunkWrites.keys()].some((file) => file.startsWith(session.chunksRoot + path.sep))) return false;
    session.cleaning = true;
    return true;
  },
  forget: (id) => { resumableSessions.delete(id); scheduleTransferProgress(); },
  report: (message, err) => fastify.log.warn({ err }, message),
});
const serverStartedAt = new Date().toISOString();
const diagnosticHits = [];
const clientErrors = [];

// ── Security headers ──────────────────────────────────────────────────────────
fastify.addHook("onRequest", async (req, reply) => {
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Frame-Options", "DENY");
  reply.header("Referrer-Policy", "no-referrer");
  // Permissive CORS so any device on the LAN can self-test candidate URLs.
  reply.header("Access-Control-Allow-Origin", "*");
  reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  reply.header("Access-Control-Allow-Headers", `Authorization, Content-Type, X-Requested-With, ${privateProofHeader}, ${privateBodyTypeHeader}`);
  reply.header("Access-Control-Expose-Headers", `${privateLengthHeader}, ${privateMetaHeader}`);
  if (req.method === "OPTIONS") {
    reply.code(204);
    reply.header("Content-Length", "0");
    return reply.send();
  }
});

const publicApi = new Set([
  "/api/info", "/api/ping", "/api/health", "/api/pair", "/api/pair/claim",
  "/api/pair/private/start", "/api/pair/private/finish",
]);
const hostApi = new Set(["/api/qr", "/api/devices", "/api/diagnostics", "/api/diagnose", "/api/pairing-code/reset"]);
const clientApiScopes = new Map([
  ["GET /api/client/session", null],
  ["POST /api/client/forget", null],
  ["POST /api/diagnostics/transfer", "send"],
  ["POST /api/clipboard", "clipboard"],
  ["GET /api/clipboard/latest", "clipboard"],
  ["POST /api/upload", "send"],
  ["POST /api/upload/session/start", "send"],
  ["GET /api/upload/session/:uploadId", "send"],
  ["PUT /api/upload/session/:uploadId/chunk", "send"],
  ["POST /api/upload/session/:uploadId/complete", "send"],
  ["POST /api/upload/session/:uploadId/control", "send"],
  ["GET /api/history", "receive"],
  ["POST /api/download-ticket", "receive"],
  ["GET /api/download/:uploadId/:filePath", "receive"],
  ["POST /api/direct/read", "receive"],
  ["POST /api/client/private-download", "receive"],
]);
const permitsScope = (session, scope) => session?.role === "client" && (scope === null || session.scopes.includes(scope));
const downloadGrants = new Map();
function clientTransferSignal(request) {
  if (request.privateHttp) return request.privateHttp.signal;
  const session = request.clientSession;
  if (!session) return undefined;
  return AbortSignal.any([
    session.revoked.signal,
    AbortSignal.timeout(Math.max(0, session.expiresAt - Date.now())),
  ]);
}

function fromLoopback(request) {
  const ip = request.raw.socket.remoteAddress?.replace(/^::ffff:/, "") || "";
  try {
    const hostname = new URL(`http://${request.headers.host}`).hostname;
    return (/^127\./.test(ip) || ip === "::1") &&
      ((net.isIPv4(hostname) && hostname.startsWith("127.")) || ["localhost", "[::1]"].includes(hostname));
  } catch { return false; }
}
fastify.decorateRequest("clientSession", null);
fastify.decorateRequest("hostAdmin", false);
fastify.addHook("onRequest", async (request, reply) => {
  const pathname = request.url.split("?")[0];
  if (/^\/host(?:\.html|\/)?$/.test(pathname)) {
    return reply.redirect(fromLoopback(request) ? "/" : "/join");
  }
  if (!pathname.startsWith("/api/") || publicApi.has(pathname)) return;
  reply.header("Cache-Control", "no-store");
  request.hostAdmin = pairing.admin(request);
  if (pathname.startsWith("/api/admin/") || pathname.startsWith("/api/diagnose/") || hostApi.has(pathname)) {
    if (!request.hostAdmin) return reply.code(403).send({ ok: false, error: "Host administration requires a local admin session." });
    return;
  }
  if (request.hostAdmin) return;
  const token = bearer(request.headers.authorization);
  request.clientSession = pairing.client(token);
  if (!request.clientSession && request.headers[privateProofHeader]) {
    const session = pairing.client(token, { privateTransport: true });
    if (session && authenticatePrivateHttp(request, session)) request.clientSession = session;
  }
  if (!request.clientSession && request.method === "GET" && pathname.startsWith("/api/download/")) {
    const grant = downloadGrants.get(new URL(request.url, "http://nearshare").searchParams.get("ticket"));
    if (grant?.expiresAt > Date.now() && grant.pathname === pathname) {
      if (grant.admin && fromLoopback(request)) return;
      if (!grant.admin) request.clientSession = pairing.client(grant.token);
    }
  }
  if (!request.clientSession) return reply.code(401).send({ ok: false, error: "Pair with this host to continue." });
  const method = request.method === "HEAD" ? "GET" : request.method;
  if (!permitsScope(request.clientSession, clientApiScopes.get(`${method} ${request.routeOptions.url}`))) {
    return reply.code(403).send({ ok: false, error: "This client session does not have access to that operation." });
  }
});
// Body parsing can outlast the authorization decision in onRequest.
fastify.addHook("preHandler", async (request, reply) => {
  const session = request.clientSession;
  if (session && (session.revoked.signal.aborted || session.expiresAt <= Date.now())) {
    return reply.code(401).send({ ok: false, error: "The client session ended." });
  }
});

fastify.get("/", async (request, reply) =>
  fromLoopback(request) ? reply.sendFile("index.html") : reply.redirect("/join"));
fastify.get("/index.html", async (request, reply) =>
  fromLoopback(request) ? reply.sendFile("index.html") : reply.redirect("/join"));
fastify.get("/join", async (_, reply) => reply.sendFile("join.html"));

// ═══════════════════════════════════════════════════════════════════════════════
// API ROUTES
// ═══════════════════════════════════════════════════════════════════════════════

fastify.get("/api/info", async () => {
  const addresses = getLocalUrls();
  const lanAddresses = addresses.filter((u) => !u.includes("localhost"));
  const primaryLanUrl = getPrimaryLanUrl();

  return {
    app: "NearShare",
    version: VERSION,
    protocolVersion: 2,
    deviceHost: DEVICE_HOST || null,
    deviceId: serverDeviceId,
    deviceName: serverDeviceName,
    port: PORT,
    addresses,
    lanAddresses,
    primaryLanUrl,
    maxFileSizeBytes: MAX_FILE_BYTES,
    privatePairing: pairing.requiresPrivate(),
  };
});

// QR code endpoint — returns base64 PNG for the primary local network URL
fastify.get("/api/qr", async () => {
  const primary = getPrimaryLanUrl();
  const joinUrl = new URL("/join", primary);
  const { code, privatePairing: protectedInvite } = pairing.state();
  joinUrl.hash = new URLSearchParams({ code, name: serverDeviceName.slice(0,70), ...(protectedInvite ? { private: "1" } : {}) }).toString();
  const qr = await QRCode.toDataURL(joinUrl.href, {
    width: 256,
    margin: 4,
    color: { dark: "#101820", light: "#ffffff" },
  });
  return { qr, url: joinUrl.href };
});

// Lightweight reachability endpoint used by the diagnostics panel
fastify.get("/api/ping", async () => ({ ok: true, at: new Date().toISOString() }));
fastify.get("/api/health", async (_, reply) => {
  return reply.header("Cache-Control", "no-store").send({ ok: true, version: VERSION, port: PORT, time: new Date().toISOString() });
});

fastify.get("/api/diagnostics", async (_, reply) => {
  const bound = fastify.server.address();
  const adapters = getInterfaceReport().filter(({ internal }) => !internal).map((adapter) => ({
    name: adapter.name,
    address: adapter.address,
    url: `http://${adapter.address}:${PORT}`,
    reachable: HOST === "0.0.0.0" || HOST === "::" || HOST === adapter.address,
  }));
  return reply.header("Cache-Control", "no-store").send({
    boundAddress: typeof bound === "object" ? bound?.address : bound,
    port: PORT,
    platform: process.platform,
    primaryLanUrl: getPrimaryLanUrl(),
    adapters,
    networkProfiles: await windowsNetworkProfiles(),
  });
});

fastify.post("/api/diagnostics/transfer", { bodyLimit: 16 * 1024 + privateRecordOverhead }, async (request, reply) => {
  if (!Buffer.isBuffer(request.body) || request.body.length === 0 || request.body.length > 16 * 1024) {
    return reply.code(400).send({ error: "Send a nonempty binary payload up to 16 KiB." });
  }
  return reply.header("Cache-Control", "no-store").type("application/octet-stream").send(request.body);
});

// Heartbeat — every page load reports in so the host can see which devices
// actually managed to load the app over the LAN.
fastify.post("/api/diagnose/heartbeat", async (request) => {
  const body = request.body || {};
  const entry = {
    url: String(body.url || "unknown").slice(0, 300),
    name: cleanName(body.name),
    ip: request.ip || "unknown",
    userAgent: String(request.headers["user-agent"] || "unknown").slice(0, 200),
    at: new Date().toISOString(),
  };
  const last = diagnosticHits[0];
  const SIXTY_SECONDS = 60 * 1000;
  if (
    last &&
    last.ip === entry.ip &&
    last.name === entry.name &&
    Date.now() - new Date(last.at).getTime() < SIXTY_SECONDS
  ) {
    last.at = entry.at;
    last.url = entry.url;
  } else {
    diagnosticHits.unshift(entry);
    if (diagnosticHits.length > 50) diagnosticHits.pop();
  }
  return { ok: true };
});

// Full network diagnostic report
fastify.get("/api/diagnose", async () => buildDiagnoseReport());

// Client-side error log — phones report render/runtime crashes here so a
// blank screen can always be diagnosed from the host.
fastify.post("/api/diagnose/log", async (request) => {
  const body = request.body || {};
  clientErrors.unshift({
    message: String(body.message || "Unknown client error").slice(0, 500),
    stack: String(body.stack || "").slice(0, 4000),
    url: String(body.url || "unknown").slice(0, 300),
    userAgent: String(request.headers["user-agent"] || "unknown").slice(0, 200),
    at: new Date().toISOString(),
  });
  if (clientErrors.length > 50) clientErrors.pop();
  return { ok: true };
});

// Pairing and host administration
function pairingResponse(reply, result) {
  const { status, retryAfter, ...body } = result;
  if (retryAfter) reply.header("Retry-After", String(retryAfter));
  return reply.header("Cache-Control", "no-store").code(status).send({
    ok: status < 400, ...body,
    ...(status === 200 ? { host: { deviceId: serverDeviceId, deviceName: serverDeviceName } } : {}),
  });
}

function pairingDevice(request) {
  const body = request.body || {};
  return {
    id: cleanId(body.deviceId) || crypto.randomUUID(),
    name: cleanName(body.name),
    address: request.ip,
    userAgent: request.headers["user-agent"] || "unknown",
  };
}

fastify.post("/api/pair", { bodyLimit: 8192 }, async (request, reply) =>
  pairingResponse(reply, pairing.requestJoin({
    code: request.body?.code, device: pairingDevice(request), origin: request.ip,
  })));

fastify.post("/api/pair/private/start", { bodyLimit: 2048 }, async (request, reply) =>
  pairingResponse(reply, pairing.startPrivate({
    startLoginRequest: request.body?.startLoginRequest, device: pairingDevice(request), origin: request.ip,
  })));

fastify.post("/api/pair/private/finish", { bodyLimit: 2048 }, async (request, reply) =>
  pairingResponse(reply, pairing.finishPrivate({
    challengeId: request.body?.challengeId, finishLoginRequest: request.body?.finishLoginRequest, origin: request.ip,
  })));

fastify.post("/api/pair/claim", { bodyLimit: 1024 }, async (request, reply) =>
  pairingResponse(reply, pairing.claim(request.body?.pending, request.body?.proof)));

fastify.get("/api/client/session", async (request, reply) => {
  if (!request.clientSession) return reply.code(403).send({ ok: false, error: "Client session required." });
  return { ok: true, host: { deviceName: serverDeviceName }, device: request.clientSession.device };
});
fastify.post("/api/client/forget", async (request, reply) => {
  if (!request.clientSession) return reply.code(403).send({ ok: false, error: "Client session required." });
  const { id } = request.clientSession.device;
  pairing.revoke(id);
  sockets.get(id)?.close(1008, "Host forgotten");
  return { ok: true };
});

fastify.get("/api/admin/state", async () => ({
  ...pairing.state(),
  devices: [...pairedDevices.values()].map(pubDevice),
  deviceNames: deviceNames.preferences(),
  instance: serverDeviceId, inbox: INBOX_DIR, lanUrl: getPrimaryLanUrl(), port: PORT,
  networkName: getInterfaceReport().find(({ address }) => address === URL.parse(getPrimaryLanUrl())?.hostname)?.name,
  direct: sockets.get(serverDeviceId)?.direct === true,
  storageBusy: finalizing.size > 0,
  portFallback: PREFERRED_PORT > 0 && PORT !== PREFERRED_PORT ? { preferred: PREFERRED_PORT, bound: PORT } : null,
  addresses: getLocalUrls(),
  transfers: [...resumableSessions.values()].filter((session) => session.status === "active")
    .slice(-50).map((session) => ({
      id: session.uploadId, sender: session.senderName, updatedAt: session.updatedAt,
      files: session.files.map((file) => ({
        name: file.originalName,
        received: file.uploadedChunks.size,
        total: file.totalChunks,
        bytes: file.bytes,
        receivedBytes: [...file.uploadedChunks].reduce((bytes, index) => bytes + expectedChunkBytes(file, session.chunkSize, index), 0),
      })),
    })),
}));
fastify.get("/api/admin/logs", async () => ({ entries: pairing.audit }));
fastify.get("/api/admin/cleanup", async () => partialCleanup.inspect());
fastify.post("/api/admin/cleanup", async (request, reply) => {
  try {
    if (request.body?.rules) partialCleanup.configure(request.body.rules);
    if (request.body?.confirmed === true) return partialCleanup.clean();
    return partialCleanup.inspect();
  } catch (error) { return reply.code(400).send({ error: error.message }); }
});
fastify.post("/api/admin/code", async () => pairing.regenerate());
fastify.post("/api/pairing-code/reset", async () => pairing.regenerate());
fastify.post("/api/admin/settings", async (request, reply) => {
  const { approval, privatePairing: privateMode } = request.body ?? {};
  if ((approval === undefined && privateMode === undefined) ||
      (approval !== undefined && typeof approval !== "boolean") ||
      (privateMode !== undefined && typeof privateMode !== "boolean")) {
    return reply.code(400).send({ ok: false, error: "Supply a valid host setting." });
  }
  try {
    const exchange = privateMode === undefined ? undefined : privateMode ? await createPrivatePairing() : null;
    if (!pairing.configure({ approval, exchange }, writeHostPreferences)) {
      return reply.code(409).send({ ok: false, error: "Remove connected devices and resolve pending requests before changing Private mode." });
    }
    return { ok: true };
  } catch (err) {
    request.log.error({ err }, "Could not save host preferences");
    return reply.code(500).send({ ok: false, error: "Could not save host settings. Check that NearShare can write to the inbox." });
  }
});
fastify.post("/api/admin/pending/:id", async (request, reply) => {
  if (typeof request.body?.allow !== "boolean") return reply.code(400).send({ ok: false, error: "Supply an approval decision." });
  if (!pairing.decide(request.params.id, request.body.allow)) return reply.code(404).send({ ok: false, error: "Approval request expired." });
  return { ok: true };
});
fastify.post("/api/admin/device-names", async (request, reply) => {
  const { style, autoRemove } = request.body ?? {};
  if ((style === undefined && autoRemove === undefined) || (style !== undefined && !nameStyles.includes(style)) ||
      (autoRemove !== undefined && typeof autoRemove !== "boolean")) return reply.code(400).send({ error: "Choose a device name style." });
  deviceNames.configure({ style, autoRemove });
  for (const device of pairedDevices.values()) device.name = deviceNames.name(device.id) || device.name;
  broadcast({ type: "devices", devices: getDeviceList() });
  return { ok: true };
});
fastify.post("/api/admin/devices/:id/name", async (request, reply) => {
  const id = request.params.id;
  if (!deviceNames.rename(id, request.body?.name)) return reply.code(404).send({ error: "Choose a name for a known device." });
  const row = pairedDevices.get(id);
  if (row) row.name = deviceNames.name(id);
  broadcast({ type: "devices", devices: getDeviceList() });
  return { ok: true };
});
fastify.delete("/api/admin/devices/:id", async (request) => {
  const id = request.params.id;
  pairing.revoke(id);
  sockets.get(id)?.close(1008, "Access revoked");
  sockets.delete(id);
  pairedDevices.delete(id);
  deviceNames.remove(id);
  broadcast({ type: "devices", devices: getDeviceList() });
  return { ok: true };
});

fastify.get("/api/devices", async () => ({
  host: { id: serverDeviceId, name: serverDeviceName, online: true },
  devices: getDeviceList(),
}));

// Clipboard sync
fastify.post("/api/clipboard", async (request) => {
  const body = request.body || {};
  const item = {
    type: String(body.type || "text").slice(0, 20),
    content: String(body.content || "").slice(0, 500_000),
    senderId: request.clientSession?.device.id ?? cleanId(body.senderId),
    senderName: request.clientSession?.device.name ?? (cleanName(body.senderName) || "Unknown device"),
    at: new Date().toISOString(),
  };
  latestClipboard = item;
  broadcast({ type: "clipboard-update", item }, item.senderId);
  return { ok: true };
});

fastify.get("/api/clipboard/latest", async () => ({ item: latestClipboard }));

registerInbox(fastify,INBOX_DIR,uploadHistory);
const directTransfer = installDirect({fastify,sockets,sessions:resumableSessions,history:uploadHistory,hostId:serverDeviceId,send,inbox:INBOX_DIR});

// Resumable upload: create or resume a chunk session
fastify.post("/api/upload/session/start", async (request, reply) => {
  const body = request.body || {};
  const sender = request.hostAdmin ? localHostDevice : request.clientSession?.device;
  const senderId = sender.id;
  const senderName = sender.name;
  const senderRole = request.hostAdmin ? "host" : "client";
  const targetId = cleanId(body.targetId);
  const targetRole = !targetId || targetId === serverDeviceId ? "host" : "client";
  const direct = body.direct === true && directTransfer.negotiate(senderId,targetRole==="host"?serverDeviceId:targetId);
  const gestureMode = Boolean(body.gestureMode);
  const note = String(body.note || "").slice(0, 500);
  const incomingFiles = Array.isArray(body.files) ? body.files : [];
  const resumeUploadId = cleanId(body.resumeUploadId);
  const recovery = body.recover === true;

  if (recovery && !resumeUploadId) {
    return reply.code(400).send({ ok: false, error: "Enter an upload resume ID." });
  }

  if (!incomingFiles.length) {
    reply.code(400);
    return { ok: false, error: "No files provided." };
  }

  if (incomingFiles.length > 10000) {
    return reply.code(400).send({ ok: false, error: "A session can contain up to 10,000 files." });
  }
  const files = incomingFiles.map((f, idx) => {
    const bytes = clampInt(f?.size, 0, Number.MAX_SAFE_INTEGER);
    const rel = safePath(f?.relativePath || f?.name || `file-${idx}`);
    const originalName = String(f?.name || path.basename(rel)).slice(0, 255);
    const mimeType = String(f?.type || "application/octet-stream").slice(0, 120);
    const lastModified = clampInt(f?.lastModified, 0, Number.MAX_SAFE_INTEGER);
    const signature = makeFileSignature(rel, bytes, mimeType, lastModified);
    return {
      originalName,
      relativePath: rel,
      bytes,
      mimeType,
      lastModified,
      signature,
      totalChunks: 0,
      uploadedChunks: new Set(),
      fileSha256: null,
    };
  });

  const paths = files.map(({ relativePath }) => relativePath.toLowerCase()).sort();
  const uniquePaths = new Set(paths);
  if (uniquePaths.size !== paths.length || paths.some((file) => {
    const parents = file.split("/");
    if(parents.some(p=>/[. ]$/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p)))return true;
    const first = parents[0];
    if ([".session.json", ".chunks", ".session.json.tmp", ".nearshare-trash"].includes(first)) return true;
    while (parents.length > 1) {
      parents.pop();
      if (uniquePaths.has(parents.join("/"))) return true;
    }
    return false;
  })) {
    return reply.code(400).send({ ok: false, error: "Conflicting or reserved file paths." });
  }

  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const chunkSize = chooseChunkSize(totalBytes, clampInt(body.preferredChunkSize, 0, 8 * 1024 * 1024));

  // Try resuming an existing session when resumeUploadId is provided
  if (resumeUploadId && resumableSessions.has(resumeUploadId)) {
    const existing = resumableSessions.get(resumeUploadId);
    if (existing.cleaning) return reply.code(409).send({ error: "This expired transfer is being removed." });
    const currentSender = existing.senderId === senderId && (existing.senderRole == null || existing.senderRole === senderRole);
    const recoverableSender = recovery && (existing.senderRole == null || existing.senderRole === senderRole);
    const existingTargetsHost = existing.targetRole === "host" || (existing.targetRole == null && !existing.targetId);
    const sameTarget = existing.targetId === targetId || (existingTargetsHost && targetRole === "host");
    const matches =
      existing.status === "active" &&
      (currentSender || recoverableSender) && sameTarget &&
      existing.files.length === files.length &&
      existing.files.every((f, i) => f.signature === files[i].signature);

    if (matches) {
      if (finalizing.has(existing.uploadId)) {
        return reply.code(409).send({ ok: false, error: "Wait for the current finalization attempt to finish, then retry." });
      }
      if (recovery) {
        existing.senderId = senderId;
        existing.senderName = senderName;
        existing.senderRole = senderRole;
      }
      existing.targetId = targetId;
      existing.targetRole = targetRole;
      delete existing.control;
      existing.updatedAt = new Date().toISOString();
      existing.received = existing.files.reduce((sum,file)=>sum+[...file.uploadedChunks].reduce((bytes,c)=>bytes+expectedChunkBytes(file,existing.chunkSize,c),0),0);
      await persistSession(existing);
      if(direct)directTransfer.notify(existing,true);
      return {
        ok: true,
        resumed: true,
        direct: Boolean(existing.direct && direct),
        uploadId: existing.uploadId,
        chunkSize: existing.chunkSize,
        files: existing.files.map((f, i) => ({
          index: i,
          relativePath: f.relativePath,
          bytes: f.bytes,
          totalChunks: f.totalChunks,
          uploadedChunks: [...f.uploadedChunks].sort((a, b) => a - b),
        })),
      };
    }
  }
  if (recovery) {
    return reply.code(409).send({ ok: false, error: "Resume ID doesn't match the selected files or destination." });
  }

  const space=await fs.promises.statfs(INBOX_DIR).catch(()=>null);
  if(space && space.blocks>0 && totalBytes*(direct?1:2)>space.bavail*space.bsize){
    return reply.code(507).send({error:"Not enough free storage in the host inbox."});
  }
  const uploadId = crypto.randomUUID();
  const now = new Date();
  const folderName = `${formatDateForFolder(now)}-${uploadId.slice(0, 8)}`;
  const uploadRoot = path.join(INBOX_DIR, folderName);
  const chunksRoot = path.join(uploadRoot, ".chunks");
  await fs.promises.mkdir(chunksRoot, { recursive: true });
  await partialCleanup.record(uploadRoot, uploadId);

  files.forEach((f) => {
    f.totalChunks = Math.max(1, Math.ceil(f.bytes / chunkSize));
  });

  const session = {
    uploadId,
    direct, encrypted: Boolean(request.privateHttp || pairing.requiresPrivate()),
    folderName,
    uploadRoot,
    chunksRoot,
    senderId,
    senderName,
    senderRole,
    targetId,
    targetRole,
    gestureMode,
    note,
    chunkSize,
    status: "active",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    files,
  };

  resumableSessions.set(uploadId, session);
  await persistSession(session);
  scheduleTransferProgress();
  directTransfer.notify(session,true);

  return {
    direct,
    ok: true,
    resumed: false,
    uploadId,
    chunkSize,
    files: session.files.map((f, i) => ({
      index: i,
      relativePath: f.relativePath,
      bytes: f.bytes,
      totalChunks: f.totalChunks,
      uploadedChunks: [],
    })),
  };
});

// Resumable upload: session status
const isUploadSender = (upload, id) => Boolean(id) && upload.senderRole !== "host" && upload.senderId === id;
const canManageUpload = (request, upload) => request.hostAdmin || isUploadSender(upload, request.clientSession?.device.id);

fastify.get("/api/upload/session/:uploadId", async (request, reply) => {
  const uploadId = cleanId(request.params.uploadId);
  if (!uploadId || !resumableSessions.has(uploadId)) {
    reply.code(404);
    return { ok: false, error: "Upload session not found." };
  }

  const session = resumableSessions.get(uploadId);
  if (!canManageUpload(request, session)) {
    return reply.code(403).send({ ok: false, error: "This upload belongs to another device." });
  }
  return {
    ok: true,
    uploadId: session.uploadId,
    status: session.status,
    chunkSize: session.chunkSize,
    files: session.files.map((f, i) => ({
      index: i,
      signature: f.signature,
      relativePath: f.relativePath,
      bytes: f.bytes,
      totalChunks: f.totalChunks,
      uploadedChunks: [...f.uploadedChunks].sort((a, b) => a - b),
    })),
  };
});

const chunkWrites = new Map();

function expectedChunkBytes(file, chunkSize, index) {
  return Math.min(chunkSize, file.bytes - index * chunkSize);
}

// Resumable upload: receive one chunk
fastify.put("/api/upload/session/:uploadId/chunk", async (request, reply) => {
  const uploadId = cleanId(request.params.uploadId);
  const fileIndex = clampInt(request.query.fileIndex, 0, 100000);
  const chunkIndex = clampInt(request.query.chunkIndex, 0, 100000000);

  if (!uploadId || !resumableSessions.has(uploadId)) {
    reply.code(404);
    return { ok: false, error: "Upload session not found." };
  }

  const session = resumableSessions.get(uploadId);
  if (!canManageUpload(request, session)) {
    return reply.code(403).send({ ok: false, error: "This upload belongs to another device." });
  }
  if (session.status !== "active" || session.control || session.cleaning) {
    reply.code(409);
    return { ok: false, error: "Upload session is not active." };
  }

  const fileMeta = session.files[fileIndex];
  if (!fileMeta) {
    reply.code(400);
    return { ok: false, error: "Invalid file index." };
  }
  if (chunkIndex < 0 || chunkIndex >= fileMeta.totalChunks) {
    reply.code(400);
    return { ok: false, error: "Invalid chunk index." };
  }

  const fileChunkDir = path.join(session.chunksRoot, `f-${fileIndex}`);
  if (!session.direct) await fs.promises.mkdir(fileChunkDir, { recursive: true });
  if (session.cleaning || !resumableSessions.has(uploadId)) return reply.code(409).send({ error: "This expired transfer is being removed." });
  const partPath = path.join(fileChunkDir, `c-${chunkIndex}.part`);
  assertInside(session.uploadRoot, partPath);

  const activeWrite = chunkWrites.get(partPath);
  const alreadyHad = Boolean(activeWrite) || fileMeta.uploadedChunks.has(chunkIndex);
  if (activeWrite) await activeWrite;
  if (!alreadyHad) {
    const body = request.body;
    if (!Buffer.isBuffer(body)) {
      reply.code(415);
      return { ok: false, error: "Chunk body must be binary." };
    }
    const expectedBytes = expectedChunkBytes(fileMeta, session.chunkSize, chunkIndex);
    if (body.length !== expectedBytes) {
      return reply.code(400).send({ ok: false, error: "Invalid chunk length." });
    }
    const write = (async () => {
      if(session.direct) await writeRange(session,fileIndex,chunkIndex*session.chunkSize,body);
      else {
        const tempPath = partPath + ".tmp";
        await fs.promises.writeFile(tempPath, body);
        await fs.promises.rename(tempPath, partPath);
      }
      fileMeta.uploadedChunks.add(chunkIndex);
      session.updatedAt = new Date().toISOString();
      try {
        await persistSession(session);
        session.received=(session.received??0)+body.length;
        recordBytes(session, body.length);
        scheduleTransferProgress();
        directTransfer.notify(session);
      } catch (error) {
        fileMeta.uploadedChunks.delete(chunkIndex);
        throw error;
      }
    })();
    chunkWrites.set(partPath, write);
    try {
      await write;
    } finally {
      chunkWrites.delete(partPath);
    }
  }

  return {
    ok: true,
    alreadyHad,
    fileIndex,
    chunkIndex,
    receivedChunks: fileMeta.uploadedChunks.size,
    totalChunks: fileMeta.totalChunks,
  };
});

// Resumable upload: finalize and assemble files
const finalizing = new Set();

fastify.post("/api/upload/session/:uploadId/control", async (request, reply) => {
  const session = resumableSessions.get(cleanId(request.params.uploadId));
  if (!session || !canManageUpload(request, session)) return reply.code(404).send({ error: "Transfer unavailable." });
  if (session.status !== "active" || finalizing.has(session.uploadId)) return reply.code(409).send({ error: "This transfer cannot be changed now." });
  if (!["paused", "cancelled"].includes(request.body?.state)) return reply.code(400).send({ error: "Choose Pause or Cancel." });
  session.control = request.body.state;
  session.updatedAt = new Date().toISOString();
  await persistSession(session);
  scheduleTransferProgress();
  return { ok: true };
});

const lastProgress = new WeakMap();
const socketAlive = new WeakMap();
let progressTimer;
function publishTransferProgress() {
  progressTimer = undefined;
  const all = [...resumableSessions.values()].filter((session) => session.status === "active")
    .slice(-100).map((session) => transferProgress(session, {
      connected: session.senderRole === "host" || sockets.has(session.senderId),
      verifying: finalizing.has(session.uploadId), hostId: serverDeviceId, abandonMs: partialCleanup.rules().abandonHours * DAY / 24,
    }));
  for (const [id, socket] of sockets) {
    const transfers = id === serverDeviceId ? all : all.filter((row) => row.senderId === id || row.targetId === id);
    const key = JSON.stringify(transfers);
    if (!transfers.length && !lastProgress.has(socket)) continue;
    if (key === lastProgress.get(socket)) continue;
    lastProgress.set(socket, key);
    send(socket, { type: "transfer-progress", transfers });
  }
}
function scheduleTransferProgress() {
  progressTimer ??= setTimeout(publishTransferProgress, 100).unref();
}
const transferHeartbeat = setInterval(scheduleTransferProgress, 900).unref();
const presenceHeartbeat = setInterval(() => {
  for (const socket of sockets.values()) {
    if (socketAlive.get(socket) === false) socket.terminate();
    else if (socket.readyState === 1) {
      socketAlive.set(socket, false);
      socket.ping();
    }
  }
}, 4200).unref();

fastify.post("/api/upload/session/:uploadId/complete", async (request, reply) => {
  const uploadId = cleanId(request.params.uploadId);
  const completed = uploadHistory.find((item) => item.uploadId === uploadId);
  if (completed && canManageUpload(request, completed)) return { ok: true, upload: completed };
  if (!uploadId || !resumableSessions.has(uploadId)) {
    reply.code(404);
    return { ok: false, error: "Upload session not found." };
  }

  const session = resumableSessions.get(uploadId);
  if (!canManageUpload(request, session)) {
    return reply.code(403).send({ ok: false, error: "This upload belongs to another device." });
  }
  if (session.status !== "active" || session.control || session.cleaning) {
    reply.code(409);
    return { ok: false, error: "Upload session is not active." };
  }

  const expectedDigests = request.body?.sha256s;
  if (session.direct && !expectedDigests) return reply.code(400).send({error:"Direct transfers require SHA-256."});
  if (expectedDigests !== undefined && (!Array.isArray(expectedDigests) ||
      expectedDigests.length !== session.files.length ||
      expectedDigests.some((digest) => typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)))) {
    return reply.code(400).send({ ok: false, error: "Invalid file digests." });
  }

  const missing = [];
  for (let i = 0; i < session.files.length; i++) {
    const f = session.files[i];
    if (f.uploadedChunks.size !== f.totalChunks) {
      missing.push({
        fileIndex: i,
        relativePath: f.relativePath,
        receivedChunks: f.uploadedChunks.size,
        totalChunks: f.totalChunks,
      });
    }
  }

  if (missing.length > 0) {
    reply.code(409);
    return { ok: false, error: "Upload is incomplete.", missing };
  }

  if (finalizing.has(uploadId)) {
    return reply.code(409).send({ ok: false, error: "Upload is already being finalized." });
  }
  finalizing.add(uploadId);
  scheduleTransferProgress();

  const signal = clientTransferSignal(request);
  const savedFiles = [];
  let totalBytes = 0;

  try {
    for (let i = 0; i < session.files.length; i++) {
      signal?.throwIfAborted();
      const f = session.files[i];
      const dest = path.join(session.uploadRoot, f.relativePath);
      assertInside(session.uploadRoot, dest);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });

      let fileSha256;
      if(session.direct)fileSha256=await verifyStaged(session,i,signal);
      else {
      const fd = await fs.promises.open(dest, "w");
      const hash = crypto.createHash("sha256");
      try {
        for (let c = 0; c < f.totalChunks; c++) {
          signal?.throwIfAborted();
          const partPath = path.join(session.chunksRoot, `f-${i}`, `c-${c}.part`);
          assertInside(session.uploadRoot, partPath);
          const data = await fs.promises.readFile(partPath, { signal });
          hash.update(data);
          await fd.writeFile(data);
        }
      } finally {
        await fd.close();
      }

      const stat = await fs.promises.stat(dest);
      if (stat.size !== f.bytes) throw new Error("Assembled file length did not match session.");
      fileSha256 = hash.digest("hex");
      }
      if (expectedDigests && expectedDigests[i] !== fileSha256) {
        f.uploadedChunks.clear();
        await persistSession(session);
        return reply.code(422).send({ ok: false, error: `Checksum mismatch: ${f.relativePath}. Retry the upload.` });
      }
      f.fileSha256 = fileSha256;

      totalBytes += f.bytes;
      savedFiles.push({
        originalName: f.originalName,
        relativePath: path.relative(session.uploadRoot, dest).replaceAll(path.sep, "/"),
        bytes: f.bytes,
        mimeType: f.mimeType || "application/octet-stream",
        sha256: fileSha256,
      });
    }

    if(session.direct){
      for(const [i,file] of session.files.entries()){
        signal?.throwIfAborted();
        await fs.promises.rename(stagingPath(session,i),path.join(session.uploadRoot,file.relativePath));
      }
    }
    signal?.throwIfAborted();
    const sender = session.senderId ? pairedDevices.get(session.senderId) : null;
    if (sender) {
      sender.lastSeenAt = new Date().toISOString();
      sender.uploads = (sender.uploads || 0) + 1;
    }

    const record = {
      uploadId: session.uploadId,
      senderId: session.senderId,
      senderName: cleanName(session.senderName),
      senderRole: session.senderRole,
      targetId: session.targetId,
      targetRole: session.targetRole,
      gestureMode: Boolean(session.gestureMode),
      note: String(session.note || "").slice(0, 500),
      files: savedFiles,
      fileCount: savedFiles.length,
      totalBytes,
      folder: session.folderName,
      startedAt: session.createdAt,
      receivedAt: new Date().toISOString(),
      mode: request.privateHttp || session.encrypted ? "Private" : "Turbo",
      direct: session.direct, chunkSize:session.chunkSize,
      method: session.direct ? "direct-v1" : "chunk-stream",
      resumeEnabled: true,
      verified: Boolean(expectedDigests),
    };

    session.status = "completed";
    session.mode = record.mode;
    session.verified = record.verified;
    session.updatedAt = new Date().toISOString();
    try {
      await persistSession(session);
    } catch (error) {
      session.status = "active";
      throw error;
    }
    uploadHistory.push(record);
    if (uploadHistory.length > 1000)
      uploadHistory.splice(0, uploadHistory.length - 1000);

    await fs.promises.rm(session.chunksRoot, { recursive: true, force: true }).catch((error) => {
      fastify.log.warn({ error, uploadId }, "Unable to remove completed upload chunks");
    });

    deliverUpload(record);
    return { ok: true, upload: record };
  } catch (err) {
    if(session.direct && session.status==="active"){
      for(const i of session.files.keys()) await restoreStaging(session,i);
    }
    if (signal?.aborted && session.status === "active") {
      return reply.code(401).send({ ok: false, error: "The client session ended. Staged chunks are available for resume." });
    }
    fastify.log.error({ err, uploadId }, "Session finalize failed");
    reply.code(500);
    return { ok: false, error: err.message || "Failed to finalize upload." };
  } finally {
    finalizing.delete(uploadId);
    scheduleTransferProgress();
  }
});

// File upload (legacy multipart fallback)
fastify.post("/api/upload", async (request, reply) => {
  if (!request.isMultipart()) {
    reply.code(415);
    return { ok: false, error: "Expected multipart/form-data." };
  }

  const uploadId = crypto.randomUUID();
  const now = new Date();
  const folderName = `${formatDateForFolder(now)}-${uploadId.slice(0, 8)}`;
  const uploadRoot = path.join(INBOX_DIR, folderName);
  await fs.promises.mkdir(uploadRoot, { recursive: true });

  const meta = {
    uploadId,
    senderId: null,
    senderName: "Unknown",
    targetId: null,
    gestureMode: false,
    note: "",
  };
  const savedFiles = [];
  let totalBytes = 0;

  const signal = clientTransferSignal(request);
  const abortUpload = () => request.raw.destroy();
  signal?.addEventListener("abort", abortUpload, { once: true });
  try {
    signal?.throwIfAborted();
    for await (const part of request.parts()) {
      if (part.type === "field") {
        applyMeta(meta, part.fieldname, part.value);
        continue;
      }
      if (part.type !== "file") continue;

      const relName = safePath(
        part.fields?.relativePath?.value ||
          part.filename ||
          `file-${Date.now()}`,
      );
      const dest = path.join(uploadRoot, relName);
      assertInside(uploadRoot, dest);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await pipeline(part.file, fs.createWriteStream(dest), { signal });

      const stat = await fs.promises.stat(dest);
      totalBytes += stat.size;
      savedFiles.push({
        originalName: part.filename,
        relativePath: path.relative(uploadRoot, dest).replaceAll(path.sep, "/"),
        bytes: stat.size,
        mimeType: part.mimetype || "application/octet-stream",
      });
    }

    signal?.throwIfAborted();
    if (!savedFiles.length) {
      await fs.promises.rm(uploadRoot, { recursive: true, force: true });
      reply.code(400);
      return { ok: false, error: "No files uploaded." };
    }

    if (request.clientSession) {
      meta.senderId = request.clientSession.device.id;
      meta.senderName = request.clientSession.device.name;
    }
    const sender = meta.senderId ? pairedDevices.get(meta.senderId) : null;
    if (sender) {
      sender.lastSeenAt = new Date().toISOString();
      sender.uploads = (sender.uploads || 0) + 1;
    }

    const record = {
      uploadId,
      senderId: meta.senderId,
      senderName: cleanName(meta.senderName),
      targetId: meta.targetId,
      gestureMode: Boolean(meta.gestureMode),
      note: String(meta.note || "").slice(0, 500),
      files: savedFiles,
      fileCount: savedFiles.length,
      totalBytes,
      folder: folderName,
      receivedAt: new Date().toISOString(),
      mode: request.privateHttp ? "Private" : "Turbo",
      verified: false,
    };

    uploadHistory.push(record);
    if (uploadHistory.length > 1000)
      uploadHistory.splice(0, uploadHistory.length - 1000);

    deliverUpload(record);
    return { ok: true, upload: record };
  } catch (err) {
    if (!signal?.aborted) fastify.log.error({ err }, "Upload failed");
    await fs.promises.rm(uploadRoot, { recursive: true, force: true });
    if (signal?.aborted) {
      if (request.raw.destroyed) return reply.hijack();
      return reply.code(401).send({ ok: false, error: "The client session ended." });
    }
    reply.code(err.statusCode || 500);
    return { ok: false, error: err.message || "Upload failed." };
  } finally {
    signal?.removeEventListener("abort", abortUpload);
  }
});

const belongsToDevice = (upload, id) => !id || isUploadSender(upload, id) ||
  (upload.targetRole !== "host" && upload.targetId === id);

fastify.get("/api/history", async (request) => ({
  uploads: uploadHistory.filter((upload) => belongsToDevice(upload, request.clientSession?.device.id)).slice(-200).reverse(),
  ...(request.hostAdmin && partialCleanup.expire().length ? { expired: partialCleanup.expire() } : {}),
}));

fastify.post("/api/download-ticket", { bodyLimit: 8192 }, async (request, reply) => {
  if (request.privateHttp) return reply.code(403).send({ ok: false, error: "Private downloads require an authenticated request." });
  const id = cleanId(request.body?.uploadId);
  const file = uploadHistory.find((entry) => entry.uploadId === id && belongsToDevice(entry, request.clientSession?.device.id))
    ?.files.find((entry) => entry.relativePath === request.body?.relativePath);
  if (!file) return reply.code(404).send({ ok: false, error: "File not found." });
  const now = Date.now();
  for (const [key, grant] of downloadGrants) if (grant.expiresAt <= now) downloadGrants.delete(key);
  if (downloadGrants.size >= 1000) return reply.code(429).send({ ok: false, error: "Too many outstanding downloads." });
  const ticket = crypto.randomBytes(32).toString("base64url");
  const pathname = `/api/download/${encodeURIComponent(id)}/${encodeURIComponent(file.relativePath)}`;
  downloadGrants.set(ticket, { pathname, expiresAt: now + 120_000, token: bearer(request.headers.authorization), admin: request.hostAdmin });
  return { path: `${pathname}?ticket=${ticket}` };
});

fastify.get("/api/download/:uploadId/:filePath", async (request, reply) => {
  if (request.privateHttp) return reply.code(403).send({ ok: false, error: "Use the Private download endpoint." });
  return sendDownload(request, reply, request.params.uploadId, request.params.filePath);
});

fastify.post("/api/client/private-download", { bodyLimit: 8192 }, async (request, reply) => {
  if (!request.privateHttp) return reply.code(403).send({ ok: false, error: "Private session required." });
  return sendDownload(request, reply, request.body?.uploadId, request.body?.relativePath);
});

function sendDownload(request, reply, uploadId, filePath) {
  const upload = uploadHistory.find(
    (u) => u.uploadId === uploadId && belongsToDevice(u, request.clientSession?.device.id),
  );
  if (!upload) {
    reply.code(404);
    return { ok: false, error: "Not found." };
  }

  const rel = safePath(filePath);
  const file = upload.files.find((f) => f.relativePath === rel);
  if (!file) {
    reply.code(404);
    return { ok: false, error: "File not found." };
  }

  const abs = path.join(INBOX_DIR, upload.folder, file.relativePath);
  assertInside(path.join(INBOX_DIR, upload.folder), abs);

  const basename = path.basename(file.relativePath);
  if (request.privateHttp) request.privateDownloadBytes = file.bytes;
  const signal = request.privateHttp ? undefined : clientTransferSignal(request);
  return reply
    .header(
      "Content-Disposition",
      `attachment; filename="${basename.replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(basename)}`,
    )
    .type(file.mimeType)
    .send(fs.createReadStream(abs, signal ? { signal } : undefined));
}

// SPA fallback — serve index.html for unknown GET routes
fastify.setNotFoundHandler(async (request, reply) => {
  if (request.method !== "GET" || request.url.startsWith("/api/")) {
    reply.code(404);
    return { ok: false, error: "Not found." };
  }
  const indexPath = path.join(DIST_DIR, "index.html");
  const exists = await fs.promises
    .access(indexPath)
    .then(() => true)
    .catch(() => false);
  if (exists) {
    return reply.type("text/html").send(fs.createReadStream(indexPath));
  }
  reply.code(503);
  return { ok: false, error: "App not built yet. Run: pnpm build" };
});

// ═══════════════════════════════════════════════════════════════════════════════
// WEBSOCKET
// ═══════════════════════════════════════════════════════════════════════════════

const privateUpgrades = new WeakMap();
const privateSockets = new WeakMap();
const localHostUpgrades = new WeakSet();
const localHostDevice = {
  id: serverDeviceId, name: "This device (Host)", online: true, trusted: true,
  address: "127.0.0.1", userAgent: "NearShare host", pairedAt: serverStartedAt, lastSeenAt: serverStartedAt,
};
const clientMessageScopes = new Map([
  ["direct-ready", "receive"],
  ["ping", null],
  ["devices-request", null],
  ["gesture", "send"],
  ["cross-drag-start", "send"],
  ["cross-drag-move", "send"],
  ["cross-drag-drop", "send"],
  ["cross-drag-cancel", "send"],
  ["super-drag-start", "send"],
  ["super-drag-drop", "send"],
  ["transfer-offer", "send"],
  ["clipboard-sync", "clipboard"],
  ["send-note", "notes"],
  ["note-read", "notes"],
]);
const wss = new WebSocketServer({
  server: fastify.server,
  path: "/events",
  verifyClient: ({ req }, done) => {
    const [protocol, token, proof, extra] = String(req.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
    if (protocol === "nearshare.host.v1" && !proof && !extra) {
      if (!pairing.admin(req, token || "")) return done(false, 403, "Local host identity required");
      localHostUpgrades.add(req);
      return done(true);
    }
    if (protocol === privateSocketProtocol && !extra && /^[A-Za-z0-9_-]{43}$/.test(token ?? "")) {
      const session = pairing.client(token, { privateTransport: true });
      if (session && consumePrivateProof(session, { method: "GET", target: req.url, bodyType: "" }, proof)) {
        privateUpgrades.set(req, { token, proof });
        return done(true);
      }
    }
    done(Boolean(pairing.client(socketToken(req))), 401, "Pair with this host first");
  },
  maxPayload: 4 * 1024 * 1024 + privateRecordOverhead,
});
wss.on("error", (error) => {
  if (error.code !== "EADDRINUSE") fastify.log.warn({ err: error }, "WebSocket server error");
});

wss.on("connection", (socket, request) => {
  const localHost = localHostUpgrades.has(request);
  const exchange = privateUpgrades.get(request);
  const token = exchange?.token ?? socketToken(request);
  const role = { privateTransport: Boolean(exchange) };
  const session = pairing.client(token, role);
  if (!session && !localHost) {
    socket.close(1008, "Client session expired");
    return;
  }
  const codec = exchange ? createPrivateSocketCodec(session.privateKey, exchange.proof, true) : null;
  if (codec) privateSockets.set(socket, codec);
  const url = new URL(request.url || "/events", "http://nearshare");
  if (url.searchParams.get("diagnostic") === "1") {
    send(socket, { type: "diagnostic", ok: true });
    socket.close(1000);
    return;
  }
  const device = localHost ? localHostDevice : upsertDevice(session.device);
  sockets.get(device.id)?.close(socketReplacedCode, socketReplacedReason);
  const expiryTimer = localHost ? undefined : setTimeout(() => socket.close(1008, "Client session expired"), Math.max(1, session.expiresAt - Date.now()));
  expiryTimer?.unref();
  sockets.set(device.id, socket);
  socketAlive.set(socket, true);
  socket.on("pong", () => socketAlive.set(socket, true));
  scheduleTransferProgress();
  device.online = true;
  device.lastSeenAt = new Date().toISOString();

  send(socket, {
    type: "hello",
    host: { id: serverDeviceId, name: serverDeviceName },
    self: pubDevice(device),
    devices: getDeviceList(),
  });
  if (!localHost) broadcast(
    {
      type: "device-online",
      device: pubDevice(device),
      devices: getDeviceList(),
    },
    device.id,
  );

  socket.on("message", (raw, isBinary) => {
    const activeSession = pairing.client(token, role);
    if (!activeSession && !localHost) { socket.close(1008, "Client session expired"); return; }
    let msg;
    try {
      if (codec && !isBinary) throw new Error("Private signalling requires binary records.");
      msg = codec ? codec.decode(raw) : JSON.parse(String(raw));
    } catch {
      if (codec) socket.close(1008, "Invalid Private message");
      return;
    }
    if (localHost ? !clientMessageScopes.has(msg?.type) : !permitsScope(activeSession, clientMessageScopes.get(msg?.type))) return;
    device.lastSeenAt = new Date().toISOString();
    handleWsMessage(socket, device, msg);
  });

  socket.on("close", () => {
    clearTimeout(expiryTimer);
    if (sockets.get(device.id) !== socket) return;
    sockets.delete(device.id);
    scheduleTransferProgress();
    if (localHost) return;
    device.online = false;
    device.lastSeenAt = new Date().toISOString();
    deviceNames.seen(device.id, device.kind);
    broadcast({
      type: "device-offline",
      device: pubDevice(device),
      devices: getDeviceList(),
    });
  });

  socket.on("error", (err) =>
    fastify.log.warn({ err, deviceId: device.id }, "Socket error"),
  );
});

function handleWsMessage(socket, sender, msg) {
  if (!msg || typeof msg !== "object") return;

  switch (msg.type) {
    case "direct-ready":
      directTransfer.ready(socket,sender,msg);
      break;
    case "ping":
      send(socket, { type: "pong", at: new Date().toISOString() });
      break;

    case "gesture":
      broadcast(
        {
          type: "gesture",
          sender: pubDevice(sender),
          gesture: sanitizeGesture(msg.gesture),
          payload: sanitizePayload(msg.payload),
          at: new Date().toISOString(),
        },
        sender.id,
      );
      break;

    // OriginOS-style cross-device drag
    case "cross-drag-start":
      broadcast(
        {
          type: "cross-drag-start",
          sender: pubDevice(sender),
          sessionId: cleanId(msg.sessionId) || crypto.randomUUID(),
          fileInfo: sanitizePayload(msg.fileInfo),
        },
        sender.id,
      );
      break;

    case "cross-drag-move":
      forward(sender.id, msg.targetId, {
        type: "cross-drag-move",
        sender: pubDevice(sender),
        sessionId: cleanId(msg.sessionId),
        x: clamp(Number(msg.x), 0, 1),
        y: clamp(Number(msg.y), 0, 1),
      });
      break;

    case "cross-drag-drop":
      forward(sender.id, msg.targetId, {
        type: "cross-drag-drop",
        sender: pubDevice(sender),
        sessionId: cleanId(msg.sessionId),
        targetId: cleanId(msg.targetId),
        uploadHint: sanitizePayload(msg.uploadHint),
      });
      break;

    case "cross-drag-cancel":
      broadcast(
        {
          type: "cross-drag-cancel",
          sender: pubDevice(sender),
          sessionId: cleanId(msg.sessionId),
        },
        sender.id,
      );
      break;

    // Clipboard bridge
    case "clipboard-sync": {
      const item = {
        type: String(msg.contentType || "text").slice(0, 20),
        content: String(msg.content || "").slice(0, 500_000),
        from: pubDevice(sender),
        at: new Date().toISOString(),
      };
      latestClipboard = item;
      broadcast({ type: "clipboard-update", item }, sender.id);
      break;
    }

    case "super-drag-start":
      broadcast(
        {
          type: "super-drag-start",
          sender: pubDevice(sender),
          itemCount: clampInt(msg.itemCount, 0, 1000),
        },
        sender.id,
      );
      break;

    case "super-drag-drop":
      forward(sender.id, msg.targetId, {
        type: "super-drag-drop",
        sender: pubDevice(sender),
        targetId: cleanId(msg.targetId),
        uploadHint: sanitizePayload(msg.uploadHint),
      });
      break;

    case "transfer-offer":
      forward(sender.id, msg.targetId, {
        type: "transfer-offer",
        sender: pubDevice(sender),
        offerId: cleanId(msg.offerId) || crypto.randomUUID(),
        fileCount: clampInt(msg.fileCount, 0, 10000),
        totalBytes: clampInt(msg.totalBytes, 0, Number.MAX_SAFE_INTEGER),
        names: Array.isArray(msg.names)
          ? msg.names.slice(0, 25).map((n) => String(n).slice(0, 180))
          : [],
      });
      break;

    case "devices-request":
      send(socket, { type: "devices", devices: getDeviceList() });
      break;

    // ── Notes / Messaging ─────────────────────────────────────────────────
    case "send-note": {
      const noteId = cleanId(msg.noteId) || crypto.randomUUID();
      const payload = {
        type: "new-note",
        noteId,
        targetId: cleanId(msg.targetId),
        sender: pubDevice(sender),
        text: String(msg.text || "").slice(0, 8000),
        html: String(msg.html || "").slice(0, 16000),
        at: new Date().toISOString(),
        replyTo: cleanId(msg.replyTo) || null,
      };

      // Deliver to target
      if (msg.targetId) {
        forward(sender.id, msg.targetId, payload);
      } else {
        // Broadcast to all connected devices
        broadcast(payload, sender.id);
      }

      // Confirm delivery back to sender
      send(socket, {
        type: "note-status",
        noteId,
        status: "delivered",
        at: payload.at,
      });
      break;
    }

    case "note-read": {
      const nid = cleanId(msg.noteId);
      if (nid && msg.senderId) {
        forward(sender.id, msg.senderId, {
          type: "note-status",
          noteId: nid,
          status: "read",
          at: new Date().toISOString(),
        });
      }
      break;
    }

    default:
      send(socket, {
        type: "error",
        error: `Unknown message type: ${String(msg.type || "").slice(0, 40)}`,
      });
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

function upsertDevice({ id, name, address, userAgent }) {
  const existing = pairedDevices.get(id);
  const now = new Date().toISOString();
  name = deviceNames.name(id) || name;
  const kind = /ipad|tablet/i.test(userAgent || "") ? "tablet" : /android|iphone|mobile/i.test(userAgent || "") ? "phone" : "desktop";
  deviceNames.seen(id, kind);
  if (existing) {
    if (name) existing.name = name;
    existing.kind = kind;
    if (address) existing.address = address;
    existing.online = true;
    existing.lastSeenAt = now;
    return existing;
  }
  const device = {
    id,
    name: name || "Nearby device",
    address: address || "unknown",
    userAgent: userAgent || "unknown",
    kind,
    online: true,
    trusted: true,
    uploads: 0,
    pairedAt: now,
    lastSeenAt: now,
  };
  pairedDevices.set(id, device);
  return device;
}

function pubDevice(d) {
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    online: Boolean(d.online),
    trusted: Boolean(d.trusted),
    uploads: d.uploads || 0,
    pairedAt: d.pairedAt,
    lastSeenAt: d.lastSeenAt,
  };
}

function getDeviceList() {
  return [localHostDevice, ...pairedDevices.values()]
    .map(pubDevice)
    .sort(
      (a, b) =>
        Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
    );
}

function send(socket, msg) {
  if (socket.readyState !== socket.OPEN) return;
  const codec = privateSockets.get(socket);
  socket.send(codec ? codec.encode(msg) : JSON.stringify(msg));
}

function broadcast(msg, exceptId = null) {
  for (const [id, socket] of sockets.entries()) {
    if (id !== exceptId) send(socket, msg);
  }
}

function deliverUpload(upload) {
  for (const [id, socket] of sockets) {
    if (id === serverDeviceId || belongsToDevice(upload, id)) send(socket, { type: "files-received", upload });
  }
}

function forward(senderId, targetId, msg) {
  const tid = cleanId(targetId);
  if (tid && sockets.has(tid)) {
    send(sockets.get(tid), msg);
    return;
  }
  broadcast(msg, senderId);
}

function applyMeta(meta, field, value) {
  const f = String(field || "").trim();
  if (f === "senderId") meta.senderId = cleanId(value);
  else if (f === "senderName") meta.senderName = cleanName(value);
  else if (f === "targetId") meta.targetId = cleanId(value);
  else if (f === "gestureMode")
    meta.gestureMode = value === "true" || value === true;
  else if (f === "note") meta.note = String(value || "").slice(0, 500);
}

function assertInside(root, candidate) {
  const rel = path.relative(root, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    const e = new Error("Unsafe path rejected.");
    e.statusCode = 400;
    throw e;
  }
}

function cleanId(v) {
  const s = String(v || "")
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, "")
    .slice(0, 120);
  return s || null;
}
function cleanName(v) {
  return (
    String(v || "Nearby device")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 80) || "Nearby device"
  );
}
function sanitizeGesture(v) {
  const g = String(v || "unknown")
    .trim()
    .toLowerCase();
  return [
    "pick",
    "drop",
    "pinch",
    "release",
    "hover",
    "cancel",
    "unknown",
    "swipe-left",
    "swipe-right",
    "swipe-up",
    "swipe-down",
  ].includes(g)
    ? g
    : "unknown";
}
function sanitizePayload(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return {};
  const r = {};
  for (const [k, v] of Object.entries(p).slice(0, 30)) {
    const sk = String(k)
      .replace(/[^a-zA-Z0-9._:-]/g, "")
      .slice(0, 60);
    if (!sk) continue;
    if (typeof v === "number") r[sk] = Number.isFinite(v) ? v : 0;
    else if (typeof v === "boolean") r[sk] = v;
    else if (typeof v === "string") r[sk] = v.slice(0, 400);
  }
  return r;
}
function clamp(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}
function clampInt(v, min, max) {
  return clamp(Math.floor(Number(v)), min, max);
}

function chooseChunkSize(totalBytes, preferred = 0) {
  if (preferred >= 64 * 1024 && preferred <= 8 * 1024 * 1024) {
    return preferred;
  }
  if (totalBytes <= 25 * 1024 * 1024) return 256 * 1024;
  if (totalBytes <= 500 * 1024 * 1024) return 1024 * 1024;
  if (totalBytes <= 5 * 1024 * 1024 * 1024) return 2 * 1024 * 1024;
  return 4 * 1024 * 1024;
}

function makeFileSignature(relativePath, bytes, mimeType, lastModified) {
  return crypto
    .createHash("sha256")
    .update(`${relativePath}|${bytes}|${mimeType}|${lastModified}`)
    .digest("hex");
}

const manifestWrites = new WeakMap();

async function persistSession(session) {
  const sessionPath = path.join(session.uploadRoot, ".session.json");
  assertInside(session.uploadRoot, sessionPath);
  const serializable = {
    uploadId: session.uploadId,
    folderName: session.folderName,
    senderId: session.senderId,
    senderName: session.senderName,
    senderRole: session.senderRole,
    targetId: session.targetId,
    targetRole: session.targetRole,
    direct:session.direct, encrypted:session.encrypted,
    gestureMode: session.gestureMode,
    note: session.note,
    chunkSize: session.chunkSize,
    status: session.status,
    control: session.control,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    mode: session.mode,
    verified: session.verified,
    files: session.files.map((f) => ({
      originalName: f.originalName,
      relativePath: f.relativePath,
      bytes: f.bytes,
      mimeType: f.mimeType,
      lastModified: f.lastModified,
      signature: f.signature,
      totalChunks: f.totalChunks,
      uploadedChunks: [...f.uploadedChunks].sort((a, b) => a - b),
      fileSha256: f.fileSha256 || null,
    })),
  };
  const write = (manifestWrites.get(session) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const tempPath = sessionPath + ".tmp";
    await fs.promises.writeFile(tempPath, JSON.stringify(serializable, null, 2), "utf8");
    await fs.promises.rename(tempPath, sessionPath);
  });
  manifestWrites.set(session, write);
  await write;
}

function formatDateForFolder(d) {
  return d.toISOString().replace(/[:.]/g, "-");
}
const VIRTUAL_INTERFACE_PATTERN =
  /vmware|virtualbox|hyper-v|hyperv|vbox|docker|vethernet|wsl|tailscale|zerotier|wireguard|loopback|utun|tap[0-9]|tun[0-9]|nordvpn|expressvpn|surfshark|hamachi|radmin|isatap/i;

function getInterfaceReport() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" && a.family !== 4) continue;
      const address = String(a.address);
      const internal = Boolean(a.internal);
      const virtual = VIRTUAL_INTERFACE_PATTERN.test(name);
      const octets = address.split(".").map(Number);
      const privateRange =
        octets.length === 4 &&
        (octets[0] === 10 ||
          (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
          (octets[0] === 192 && octets[1] === 168));
      const loopback = octets.length === 4 && octets[0] === 127;
      const candidate = !internal && !virtual && !loopback && privateRange;
      let score = 0;
      if (candidate) score = 100;
      else if (!internal && !virtual && !loopback) score = 80;
      else if (!internal && privateRange) score = 30;
      else if (!internal) score = 10;
      list.push({
        name,
        address,
        internal,
        virtual,
        private: privateRange,
        loopback,
        candidate,
        score,
      });
    }
  }
  return list.sort((x, y) => y.score - x.score);
}

function getLocalUrls() {
  const urls = [];
  const seen = new Set();
  for (const r of getInterfaceReport()) {
    if (r.internal || r.loopback || (HOST !== "0.0.0.0" && HOST !== "::" && HOST !== r.address)) continue;
    const url = `http://${r.address}:${PORT}`;
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  const localUrl = `http://localhost:${PORT}`;
  if (!seen.has(localUrl)) urls.push(localUrl);
  return urls;
}

async function windowsNetworkProfiles() {
  if (process.platform !== "win32") return [];
  return new Promise((resolve) => {
    execFile("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "@(Get-NetConnectionProfile | Select-Object InterfaceAlias, NetworkCategory) | ConvertTo-Json -Compress",
    ], { timeout: 2500, windowsHide: true }, (error, stdout) => {
      if (error || !stdout.trim()) return resolve([]);
      try {
        const rows = JSON.parse(stdout);
        resolve([rows].flat().filter(Boolean).map((row) => ({
          adapter: row.InterfaceAlias,
          profile: ["Public", "Private", "DomainAuthenticated"][row.NetworkCategory] || row.NetworkCategory,
        })));
      } catch {
        resolve([]);
      }
    });
  });
}

function getPrimaryLanUrl() {
  if (DEVICE_HOST) {
    return `http://${String(DEVICE_HOST).replace(/^https?:\/\//, "")}:${PORT}`;
  }
  const urls = getLocalUrls();
  return urls.find((u) => !u.includes("localhost")) || urls[0] || `http://localhost:${PORT}`;
}

async function localPortInUse(port) {
  if (process.platform !== "win32" || (HOST !== "0.0.0.0" && HOST !== "::")) return false;
  // Windows can accept a wildcard listener even when another process owns a specific local address.
  const addresses = ["127.0.0.1", ...getInterfaceReport().filter(({ internal }) => !internal).map(({ address }) => address)];
  const occupied = await Promise.all(addresses.map((ip) => new Promise((resolve) => {
    const socket = net.createConnection({ host: ip, port });
    const finish = (result) => { socket.destroy(); resolve(result); };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.setTimeout(200, () => finish(false));
  })));
  return occupied.includes(true);
}

async function getDistInfo() {
  const indexPath = path.join(DIST_DIR, "index.html");
  try {
    const st = await fs.promises.stat(indexPath);
    return { exists: true, bytes: st.size, modifiedAt: st.mtime.toISOString() };
  } catch {
    return { exists: false, bytes: 0, modifiedAt: null };
  }
}

function getFirewallStatus() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve({
        status: "unknown",
        hint: "Non-Windows host — make sure the OS firewall allows inbound TCP on the chosen port.",
      });
      return;
    }
    const ruleName = `NearShare ${PORT}`;
    execFile(
      "netsh",
      ["advfirewall", "firewall", "show", "rule", `name=${ruleName}`],
      { timeout: 2500, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({
            status: "check_failed",
            hint:
              "Could not query Windows Firewall automatically. Open Windows Security → " +
              "Firewall & network protection → Allow an app through firewall and allow " +
              `Node.js on TCP port ${PORT}.`,
          });
          return;
        }
        if (stdout && stdout.includes("NearShare")) {
          resolve({ status: "rule_present", hint: `Inbound firewall rule '${ruleName}' exists.` });
          return;
        }
        resolve({
          status: "no_rule",
          hint:
            "No inbound firewall rule for NearShare was found — Windows may be silently " +
            "blocking other devices. Run this in an Administrator terminal to allow it:",
        });
      },
    );
  });
}

function probeListen() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", (err) => {
      resolve({ ok: false, error: err.code || err.message });
    });
    srv.listen({ port: 0, host: "0.0.0.0" }, () => {
      const addr = srv.address();
      srv.close(() => resolve({ ok: true, port: addr && addr.port }));
    });
  });
}

async function buildDiagnoseReport() {
  const [dist, firewall, listenProbe] = await Promise.all([
    getDistInfo(),
    getFirewallStatus(),
    probeListen(),
  ]);
  return {
    ok: true,
    app: "NearShare",
    version: "2.1.0",
    serverStartedAt,
    now: new Date().toISOString(),
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    port: PORT,
    hostBinding: HOST,
    deviceHost: DEVICE_HOST || null,
    boundAddress: fastify.server.address() || null,
    interfaces: getInterfaceReport(),
    candidateUrls: getLocalUrls(),
    primaryLanUrl: getPrimaryLanUrl(),
    dist,
    firewall,
    listenProbe,
    hits: [...diagnosticHits],
    clientErrors: [...clientErrors],
    uploadHistoryCount: uploadHistory.length,
    resumableSessionCount: resumableSessions.size,
  };
}

async function restoreResumableSessionsFromDisk() {
  const folders = await fs.promises.readdir(INBOX_DIR, { withFileTypes: true });

  for (const entry of folders) {
    if (!entry.isDirectory()) continue;

    const uploadRoot = path.join(INBOX_DIR, entry.name);
    const sessionPath = path.join(uploadRoot, ".session.json");

    const exists = await fs.promises
      .access(sessionPath)
      .then(() => true)
      .catch(() => false);
    if (!exists) continue;

    try {
      const raw = await fs.promises.readFile(sessionPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed?.uploadId || parsed.status !== "active") continue;

      const files = Array.isArray(parsed.files)
        ? parsed.files.map((f) => ({
            originalName: String(f.originalName || path.basename(String(f.relativePath || "file"))).slice(0, 255),
            relativePath: safePath(f.relativePath),
            bytes: clampInt(f.bytes, 0, Number.MAX_SAFE_INTEGER),
            mimeType: String(f.mimeType || "application/octet-stream").slice(0, 120),
            lastModified: clampInt(f.lastModified, 0, Number.MAX_SAFE_INTEGER),
            signature:
              String(f.signature || "") ||
              makeFileSignature(
                safePath(f.relativePath),
                clampInt(f.bytes, 0, Number.MAX_SAFE_INTEGER),
                String(f.mimeType || "application/octet-stream"),
                clampInt(f.lastModified, 0, Number.MAX_SAFE_INTEGER),
              ),
            totalChunks: Math.max(1, clampInt(f.totalChunks, 1, 100000000)),
            uploadedChunks: new Set(
              Array.isArray(f.uploadedChunks)
                ? f.uploadedChunks.filter((n) => Number.isInteger(n) && n >= 0)
                : [],
            ),
            fileSha256: typeof f.fileSha256 === "string" ? f.fileSha256 : null,
          }))
        : [];

      const session = {
        uploadId: cleanId(parsed.uploadId),
        folderName: entry.name,
        uploadRoot,
        chunksRoot: path.join(uploadRoot, ".chunks"),
        senderId: cleanId(parsed.senderId),
        senderName: cleanName(parsed.senderName),
        senderRole: parsed.senderRole,
        targetId: cleanId(parsed.targetId),
        targetRole: parsed.targetRole,
        direct:parsed.direct===true, encrypted:parsed.encrypted===true,
        gestureMode: Boolean(parsed.gestureMode),
        note: String(parsed.note || "").slice(0, 500),
        chunkSize: clampInt(parsed.chunkSize, 64 * 1024, 8 * 1024 * 1024),
        status: "active",
        control: ["paused", "cancelled"].includes(parsed.control) ? parsed.control : undefined,
        createdAt: parsed.createdAt || new Date().toISOString(),
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        files,
      };

      if (session.uploadId && files.length > 0) {
        for (const [fileIndex, file] of files.entries()) {
          if(session.direct){await restoreStaging(session,fileIndex); continue;}
          for (const chunkIndex of file.uploadedChunks) {
            const partPath = path.join(session.chunksRoot, `f-${fileIndex}`, `c-${chunkIndex}.part`);
            const part = chunkIndex < file.totalChunks ? await fs.promises.lstat(partPath).catch(() => null) : null;
            if (!part?.isFile() || part.size !== expectedChunkBytes(file, session.chunkSize, chunkIndex)) {
              file.uploadedChunks.delete(chunkIndex);
            }
          }
        }
        resumableSessions.set(session.uploadId, session);
      }
    } catch (err) {
      fastify.log.warn({ err, sessionPath }, "Failed to restore resumable session");
    }
  }
}

async function restoreUploadHistoryFromDisk() {
  const folders = await fs.promises.readdir(INBOX_DIR, { withFileTypes: true });
  const restored = [];

  for (const entry of folders) {
    if (!entry.isDirectory()) continue;

    const uploadRoot = path.join(INBOX_DIR, entry.name);
    const sessionPath = path.join(uploadRoot, ".session.json");

    const exists = await fs.promises
      .access(sessionPath)
      .then(() => true)
      .catch(() => false);
    if (!exists) continue;

    try {
      const parsed = JSON.parse(await fs.promises.readFile(sessionPath, "utf8"));
      if (!parsed?.uploadId || parsed.status !== "completed") continue;

      const rawFiles = Array.isArray(parsed.files) ? parsed.files : [];
      if (!rawFiles.length) continue;

      const verified = [];
      for (const f of rawFiles) {
        const rel = safePath(f?.relativePath);
        if (!rel) continue;
        const abs = path.join(uploadRoot, rel);
        assertInside(uploadRoot, abs);
        try {
          const st = await fs.promises.stat(abs);
          verified.push({
            originalName: String(f.originalName || path.basename(rel)).slice(0, 255),
            relativePath: path.relative(uploadRoot, abs).replaceAll(path.sep, "/"),
            bytes: st.size,
            mimeType: String(f.mimeType || "application/octet-stream").slice(0, 120),
            sha256: typeof f.fileSha256 === "string" ? f.fileSha256 : undefined,
          });
        } catch {
          // file no longer on disk — skip this entry
        }
      }

      if (!verified.length) continue;

      restored.push({
        uploadId: cleanId(parsed.uploadId),
        senderId: cleanId(parsed.senderId),
        senderName: cleanName(parsed.senderName),
        senderRole: parsed.senderRole,
        targetId: cleanId(parsed.targetId),
        targetRole: parsed.targetRole,
        direct:parsed.direct===true, encrypted:parsed.encrypted===true,
        gestureMode: Boolean(parsed.gestureMode),
        note: String(parsed.note || "").slice(0, 500),
        files: verified,
        fileCount: verified.length,
        totalBytes: verified.reduce((s, f) => s + f.bytes, 0),
        folder: entry.name,
        startedAt: parsed.createdAt,
        receivedAt: parsed.updatedAt || parsed.createdAt || new Date().toISOString(),
        mode: parsed.mode,
        method: parsed.direct ? "direct-v1" : "chunk-stream", chunkSize:parsed.chunkSize,
        resumeEnabled: true,
        verified: parsed.verified === true && verified.length === parsed.files.length,
        restored: true,
      });
    } catch (err) {
      fastify.log.warn({ err, sessionPath }, "Failed to restore history record");
    }
  }

  restored.sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt));
  uploadHistory.push(...restored.slice(-1000));
  if (uploadHistory.length > 1000) uploadHistory.splice(0, uploadHistory.length - 1000);
  if (restored.length > 0) {
    fastify.log.info(`Restored ${restored.length} completed transfer record(s) from disk`);
  }
}

// ─── Start ────────────────────────────────────────────────────────────────────
await restoreResumableSessionsFromDisk();
await restoreUploadHistoryFromDisk();
const runMaintenance = () => {
  deviceNames.prune((id) => sockets.has(id));
  for (const id of pairedDevices.keys()) if (!deviceNames.name(id) && !sockets.has(id)) pairedDevices.delete(id);
  void partialCleanup.clean({ automatic: true }).catch((err) => fastify.log.warn({ err }, "NearShare maintenance"));
};
runMaintenance();
const janitor = setInterval(runMaintenance, 300_000).unref();

try {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error("PORT must be an integer from 1 to 65535.");
  const last = Math.min(PORT + 31, 65535);
  for (;;) {
    try {
      if (await localPortInUse(PORT)) {
        const occupied = new Error(`Port ${PORT} already has a local listener.`);
        occupied.code = "EADDRINUSE";
        throw occupied;
      }
      await fastify.listen({ host: HOST, port: PORT });
      break;
    } catch (error) {
      if (error.code !== "EADDRINUSE" || PORT === last) throw error;
      PORT += 1;
    }
  }
  process.parentPort?.postMessage({ type: "nearshare-ready", port: PORT, adminToken: pairing.adminToken, instance: serverDeviceId });
  if (!process.parentPort) {
    const dashboard = `http://localhost:${PORT}/#admin=${pairing.adminToken}`;
    if (process.env.NEARSHARE_ADMIN_LINK_FILE) {
      await fs.promises.writeFile(process.env.NEARSHARE_ADMIN_LINK_FILE, dashboard, { mode: 0o600, flag: "wx" });
    } else if (process.stdout.isTTY) {
      process.stdout.write(`Local admin dashboard: ${dashboard}\n`);
    }
  }
} catch (err) {
  fastify.log.error(`Could not listen on ${HOST}:${PORT} — ${err.message}`);
  fastify.log.error(
    "Is another NearShare instance already running? Stop it first, " +
      `or start a second instance with PORT=${PORT + 1} npm start`,
  );
  process.exit(1);
}

const urls = getLocalUrls();
const primary = getPrimaryLanUrl();

fastify.log.info(`NearShare ${VERSION} running`);
fastify.log.info(`Reachable URLs for other devices:`);
for (const u of urls) fastify.log.info(`  ${u}`);
fastify.log.info(`Diagnostics: ${primary}/api/diagnose`);

if (DEVICE_HOST) {
  fastify.log.info(`DEVICE_HOST override active — advertising ${primary}`);
} else if (!urls.some((u) => !u.includes("localhost"))) {
  fastify.log.warn(
    "No LAN interface detected. Other devices cannot reach this server. " +
      "If you are sure the IP is reachable, start with DEVICE_HOST=<your-lan-ip> npm start",
  );
}

qrcodeTerminal.generate(primary, { small: true });

// ─── LAN Discovery Beacon (UDP broadcast) ────────────────────────────────────
// Announces the server on the LAN every 5 seconds so clients can auto-discover it.
const DISCOVERY_PORT = 8788;
const DISCOVERY_MESSAGE = JSON.stringify({
  type: "nearshare-discover",
  port: PORT,
  name: serverDeviceName,
});

const beacon = dgram.createSocket("udp4");
beacon.bind(() => {
  beacon.setBroadcast(true);
  fastify.log.info(`Discovery beacon broadcasting to UDP :${DISCOVERY_PORT} every 5s`);
});

let discoveryTimer = setInterval(() => {
  beacon.send(
    DISCOVERY_MESSAGE,
    DISCOVERY_PORT,
    "255.255.255.255",
    (err) => {
      if (err && err.code !== "EADDRNOTAVAIL") {
        // Non-critical — don't crash on broadcast failures
        fastify.log.debug(`Discovery broadcast skipped: ${err.message}`);
      }
    },
  );
}, 5000);

// Clean shutdown
const cleanup = () => {
  clearInterval(discoveryTimer);
  clearInterval(transferHeartbeat);
  clearInterval(presenceHeartbeat);
  clearInterval(janitor);
  clearTimeout(progressTimer);
  beacon.close();
  for (const client of wss.clients) client.terminate();
  wss.close();
  void fastify.close();
};
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
