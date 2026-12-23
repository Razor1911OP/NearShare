export const STALL_MS = 10_000;
export const DAY = 86_400_000;

export function transferState({ lastActivity, now, connected, control, verifying, abandonMs = DAY }) {
  if (control === "cancelled") return "cancelled";
  if (verifying) return "verifying";
  const age = now - lastActivity;
  if (age >= abandonMs) return "abandoned";
  if (control === "paused") return "paused";
  if (!connected) return "waiting";
  return age >= STALL_MS ? "stalled" : "active";
}

const rates = new WeakMap();
export function recordBytes(session, bytes, now = Date.now()) {
  let stats = rates.get(session);
  if (!stats) {
    stats = { samples: [], smoothed: 0, last: now };
    rates.set(session, stats);
  }
  const elapsed = Math.max(1, now - stats.last);
  stats.samples.push({ at: now, bytes });
  stats.samples = stats.samples.filter((sample) => now - sample.at < 6000).slice(-96);
  const sample = currentRate(stats, now);
  stats.smoothed += (sample - stats.smoothed) * (1 - Math.exp(-elapsed / 1600));
  stats.last = now;
}

function currentRate(stats, now) {
  const recent = stats.samples.filter((sample) => now - sample.at < 3500);
  return recent.length > 1 ? recent.slice(1).reduce((sum, sample) => sum + sample.bytes, 0) *
    1000 / Math.max(500, now - recent[0].at) : 0;
}

export function transferProgress(session, { now = Date.now(), connected, verifying, hostId, abandonMs }) {
  const total = session.files.reduce((sum, file) => sum + file.bytes, 0);
  const done = Math.min(total, session.received || 0);
  const lastActivity = Date.parse(session.updatedAt || session.createdAt);
  const state = transferState({ lastActivity, now, connected, control: session.control, verifying, abandonMs });
  const stats = rates.get(session);
  const instant = stats && state === "active" ? currentRate(stats, now) : 0;
  const speed = Math.round(instant > 0 ? stats.smoothed || instant : 0);
  return {
    id: session.uploadId, senderId: session.senderId,
    targetId: session.targetRole === "host" ? hostId : session.targetId,
    name: session.files.length === 1 ? session.files[0].originalName : `${session.files.length} files`,
    total, done, speed, instantaneous: Math.round(instant),
    eta: speed > 0 ? Math.ceil((total - done) / speed) : null,
    state, lastActivity, direct: session.direct, private: session.encrypted,
    files: session.files.slice(0, 100).map((file) => ({
      name: file.originalName, path: file.relativePath, bytes: file.bytes,
      chunks: file.uploadedChunks.size, totalChunks: file.totalChunks,
    })),
  };
}
