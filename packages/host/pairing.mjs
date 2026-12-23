import { randomBytes, randomInt, timingSafeEqual, createHash } from "node:crypto";
import { networkInterfaces } from "node:os";
import { isIP } from "node:net";
import { protectPairingReply, verifyClaimProof } from "@nearshare/shared/private-record";

const secret = () => randomBytes(32).toString("base64url");
const digest = (value) => createHash("sha256").update(String(value ?? "")).digest();
const same = (left, right) => timingSafeEqual(digest(left), digest(right));
const addressOf = (address) => String(address ?? "").replace(/^::ffff:/i, "").split("%")[0];
const loopback = (address) => {
  const normalized = addressOf(address).toLowerCase();
  return normalized === "::1" || normalized === "localhost" || (isIP(normalized) === 4 && normalized.startsWith("127."));
};
const bounded = (value, fallback, low, high) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= low && parsed <= high ? parsed : fallback;
};
const scopes = ["send", "receive", "notes", "clipboard"];
const sessionDuration = 12 * 60 * 60_000;
const pendingDuration = 5 * 60_000;

export function createPairing(instance, onAudit, { initialApproval, initialPrivatePairing, nameDevice = (device) => device, onGrant = () => {} }) {
  const adminToken = secret();
  const ttl = bounded(process.env.NEARSHARE_PAIRING_TTL_MS, 120_000, 100, 900_000);
  const limit = bounded(process.env.NEARSHARE_PAIRING_FAILURES, 5, 2, 20);
  const devSelfPair = process.env.NODE_ENV !== "production" && process.env.NEARSHARE_DEV_ALLOW_SELF_PAIR === "1";
  const clients = new Map();
  const pending = new Map();
  const attempts = new Map();
  const challenges = new Map();
  const audit = [];
  let approval = initialApproval;
  let invitation;
  let privatePairing = initialPrivatePairing;

  function record(event, details = {}) {
    const entry = { event, at: new Date().toISOString(), ...details };
    audit.unshift(entry);
    if (audit.length > 200) audit.pop();
    onAudit(entry);
  }

  function makeInvitation(mode) {
    let code;
    do { code = String(randomInt(0, 1_000_000)).padStart(6, "0"); } while (code === invitation?.code);
    return { code, expiresAt: Date.now() + ttl, exchange: mode?.createInvitation(code) };
  }

  function regenerate() {
    invitation = makeInvitation(privatePairing);
    challenges.clear();
    const { code, expiresAt } = invitation;
    return { code, expiresAt };
  }
  regenerate();

  function admin(request, token = bearer(request.headers.authorization)) {
    if (!token || !same(adminToken, token) || !loopback(request.socket?.remoteAddress ?? request.raw?.socket.remoteAddress)) return false;
    try {
      const host = new URL(`http://${request.headers.host}`);
      const origin = request.headers.origin;
      return loopback(host.hostname.replace(/^\[|\]$/g, "")) && (!origin || new URL(origin).origin === host.origin);
    } catch { return false; }
  }

  function ownDevice(address, deviceId) {
    if (deviceId === instance) return true;
    if (devSelfPair) return false;
    const normalized = addressOf(address);
    return loopback(normalized) || Object.values(networkInterfaces()).flat().some((row) => addressOf(row?.address) === normalized);
  }

  function prune() {
    const now = Date.now();
    for (const [token, value] of clients) {
      if (value.expiresAt <= now) {
        value.revoked?.abort();
        clients.delete(token);
      }
    }
    for (const [id, value] of pending) if (value.expiresAt <= now) pending.delete(id);
    for (const [ip, state] of attempts) if (state.lastAt <= now - 15 * 60_000) attempts.delete(ip);
    for (const [ip, challenge] of challenges) if (challenge.expiresAt <= now) challenges.delete(ip);
  }

  function grant(device, extra = {}) {
    for (const [key, session] of clients) if (session.device.id === device.id) {
      session.revoked.abort();
      clients.delete(key);
    }
    const token = secret();
    const session = {
      device, expiresAt: Date.now() + sessionDuration, role: "client", scopes, ...extra,
      revoked: new AbortController(),
    };
    clients.set(digest(token).toString("hex"), session);
    onGrant(device);
    return { token, expiresAt: session.expiresAt, role: session.role, scopes };
  }

  function client(token, { privateTransport = false } = {}) {
    if (!token) return null;
    const session = clients.get(digest(token).toString("hex"));
    return session && session.expiresAt > Date.now() && Boolean(session.privateKey) === privateTransport ? session : null;
  }

  function throttleJoin(ip, device, now) {
    if (ownDevice(ip, device.id)) {
      record("self-pair-rejected", { ip });
      return { status: 403, error: "This device is the host. Join from another device." };
    }
    const throttle = attempts.get(ip) ?? { failures: 0, nextAt: 0 };
    if (throttle.nextAt > now) {
      record("join-throttled", { ip });
      return { status: 429, retryAfter: Math.ceil((throttle.nextAt - now) / 1000), error: "Too many attempts. Wait before trying again." };
    }
    return null;
  }

  function chargeAttempt(ip, now) {
    const failures = (attempts.get(ip)?.failures ?? 0) + 1;
    const delay = failures >= limit ? Math.min(300_000, 30_000 * 2 ** Math.min(4, failures - limit))
      : Math.min(8000, 300 * 2 ** (failures - 1));
    attempts.set(ip, { failures, nextAt: now + delay, lastAt: now });
  }

  function rejection(ip, reason) {
    record("join-rejected", { ip, reason });
    return { status: 401, error: "The pairing code is invalid, expired, or already used." };
  }

  function acceptJoin({ device, ip, now, privateKey }) {
    if (approval && pending.size >= 64) return { status: 503, error: "The host has too many pending requests." };
    attempts.delete(ip);
    regenerate();
    device = nameDevice(device);
    if (!approval) {
      record("join-approved", { ip, deviceId: device.id });
      return { status: 200, ...grant(device, { privateKey }) };
    }
    const id = secret();
    pending.set(id, { device, privateKey, expiresAt: now + pendingDuration, status: "pending" });
    record("join-pending", { ip, deviceId: device.id });
    return { status: 202, pending: id, expiresAt: now + pendingDuration };
  }

  function requestJoin({ code, device, origin }) {
    prune();
    const ip = addressOf(origin);
    const now = Date.now();
    const blocked = throttleJoin(ip, device, now);
    if (blocked) return blocked;
    if (privatePairing) return { status: 426, error: "This host requires Private pairing." };
    const codeMatches = same(invitation.code, typeof code === "string" && /^\d{6}$/.test(code) ? code : "");
    if (!codeMatches || invitation.expiresAt <= now) {
      chargeAttempt(ip, now);
      return rejection(ip, !codeMatches ? "invalid" : "expired");
    }
    return acceptJoin({ device, ip, now });
  }

  function startPrivate({ origin, device, startLoginRequest }) {
    prune();
    if (!privatePairing) return { status: 404, error: "Private pairing is unavailable." };
    const ip = addressOf(origin);
    const now = Date.now();
    const blocked = throttleJoin(ip, device, now);
    if (blocked) return blocked;
    // An incorrect code fails on the client before it can send the final message.
    chargeAttempt(ip, now);
    if (invitation.expiresAt <= now) return rejection(ip, "expired");
    if (challenges.size >= 64 && !challenges.has(ip)) return { status: 503, error: "Too many open pairing challenges." };
    challenges.delete(ip);
    try {
      const exchange = invitation.exchange.challenge(startLoginRequest);
      const challengeId = secret();
      const expiresAt = Math.min(invitation.expiresAt, now + 20_000);
      challenges.set(ip, { challengeId, exchange, device, expiresAt });
      record("private-challenge-issued", { ip });
      return { status: 200, challengeId, loginResponse: exchange.loginResponse, invitationId: invitation.exchange.invitationId };
    } catch {
      return rejection(ip, "invalid-private-request");
    }
  }

  function finishPrivate({ origin, challengeId, finishLoginRequest }) {
    prune();
    const ip = addressOf(origin);
    const challenge = challenges.get(ip);
    if (!challenge || !same(challenge.challengeId, challengeId)) return rejection(ip, "invalid-private-challenge");
    challenges.delete(ip);
    let privateKey;
    try {
      privateKey = challenge.exchange.finish(finishLoginRequest);
    } catch {
      return rejection(ip, "invalid-private-proof");
    }
    const result = acceptJoin({ device: challenge.device, ip, now: Date.now(), privateKey });
    return result.status >= 400 ? result : {
      status: result.status, protected: protectPairingReply(privateKey, challengeId, result),
    };
  }

  function decide(id, allowed) {
    prune();
    const item = pending.get(id);
    if (!item || item.status !== "pending") return false;
    item.status = allowed ? "approved" : "denied";
    record(allowed ? "join-approved" : "join-denied", { deviceId: item.device.id });
    return true;
  }

  function claim(id, proof) {
    prune();
    const item = pending.get(id);
    if (!item) return { status: 404, error: "Approval request expired." };
    const result = { status: 202, pending: id, expiresAt: item.expiresAt };
    if (item.privateKey) {
      if (!verifyClaimProof(item.privateKey, id, proof)) return { status: 403, error: "Private approval proof required." };
      if (item.status === "denied") return { status: 403, error: "The host denied the join request." };
      if (item.status === "pending") return { status: 202, protected: protectPairingReply(item.privateKey, id, result) };
      if (!item.approvedReply) {
        item.approvedReply = protectPairingReply(item.privateKey, id, {
          status: 200, ...grant(item.device, { privateKey: item.privateKey }),
        });
        item.expiresAt = Date.now() + 20_000;
      }
      return { status: 200, protected: item.approvedReply };
    }
    if (item.status === "pending") return result;
    pending.delete(id);
    if (item.status === "denied") return { status: 403, error: "The host denied the join request." };
    return { status: 200, ...grant(item.device) };
  }

  function revoke(id) {
    for (const [token, item] of clients) {
      if (item.device.id === id) {
        item.revoked?.abort();
        clients.delete(token);
      }
    }
    for (const [key, item] of pending) if (item.device.id === id) pending.delete(key);
    record("device-revoked", { deviceId: id });
  }

  function state() {
    prune();
    return {
      code: invitation.code, expiresAt: invitation.expiresAt, approval, privatePairing: Boolean(privatePairing),
      pending: [...pending].filter(([, item]) => item.status === "pending")
        .map(([id, { device, expiresAt }]) => ({ id, device, expiresAt })),
      devices: [...new Map([...clients.values()].map(({ device }) => [device.id, device])).values()],
    };
  }

  return {
    requiresPrivate: () => Boolean(privatePairing),
    adminToken, admin, client, requestJoin, startPrivate, finishPrivate, decide, claim, revoke, state, audit, record,
    configure({ approval: nextApproval = approval, exchange: nextMode = privatePairing }, persist) {
      prune();
      const privateChanged = Boolean(nextMode) !== Boolean(privatePairing);
      if (privateChanged && (clients.size || [...pending.values()].some((item) => item.status !== "denied"))) return false;
      if (!privateChanged && nextApproval === approval) return true;
      const nextInvitation = privateChanged ? makeInvitation(nextMode) : invitation;
      persist({ approval: nextApproval, privatePairing: Boolean(nextMode) });
      if (privateChanged) {
        privatePairing = nextMode;
        invitation = nextInvitation;
        challenges.clear();
        record("private-pairing-setting-changed", { enabled: Boolean(nextMode) });
      }
      if (nextApproval !== approval) {
        approval = nextApproval;
        record("approval-setting-changed", { enabled: approval });
      }
      return true;
    },
    regenerate() { record("code-regenerated"); return regenerate(); },
  };
}

export function bearer(header) {
  return typeof header === "string" ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header)?.[1] ?? "" : "";
}

export function socketToken(request) {
  const protocols = String(request.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
  return protocols[0] === "nearshare.v1" && /^[A-Za-z0-9_-]{43}$/.test(protocols[1] ?? "") ? protocols[1] : "";
}

