import { open, rename, stat, truncate } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const stagingPath = (session, index) =>
  join(session.chunksRoot, "direct-" + index + ".part");

// Each request owns a disjoint range. Never truncate an existing range on retry.
export async function writeRange(session, index, offset, bytes) {
  const path = stagingPath(session, index);
  const fd = await open(path, "r+").catch(async (e) => {
    if (e.code !== "ENOENT") throw e;
    return open(path, "wx+", 0o600).catch((error) => {
      if (error.code !== "EEXIST") throw error;
      return open(path, "r+");
    });
  });
  try {
    let cursor = 0;
    while (cursor < bytes.length) {
      const { bytesWritten } = await fd.write(
        bytes,
        cursor,
        bytes.length - cursor,
        offset + cursor,
      );
      if (!bytesWritten) throw new Error("No space to write incoming file.");
      cursor += bytesWritten;
    }
  } finally {
    await fd.close();
  }
}

export async function verifyStaged(session, index, signal) {
  const path = stagingPath(session, index);
  const size = session.files[index].bytes;
  const actual = (await stat(path)).size;
  if (actual < size) throw new Error("Incomplete staged file. Resume the transfer.");
  if (actual > size) await truncate(path, size);
  const hash = createHash("sha256");
  for await (const block of createReadStream(path, { highWaterMark: 1024 * 1024, signal }))
    hash.update(block);
  return hash.digest("hex");
}

export async function restoreStaging(session, index) {
  const path = stagingPath(session, index);
  const file = session.files[index];
  // The process may have exited between promotion and committing the manifest.
  if (file.uploadedChunks.size === file.totalChunks && !(await stat(path).catch(() => null))) {
    await rename(join(session.uploadRoot, file.relativePath), path).catch(() => {});
  }
  const size = (await stat(path).catch(() => null))?.size;
  for (const c of file.uploadedChunks) {
    if (
      size === undefined ||
      c >= file.totalChunks ||
      size < Math.min(file.bytes, (c + 1) * session.chunkSize)
    )
      file.uploadedChunks.delete(c);
  }
}

// Private HTTP wraps these bounded responses using the existing session key.
export function installDirect({ fastify, sockets, sessions, history, hostId, send, inbox }) {
  const capable = (id) => sockets.get(id)?.direct === true && sockets.get(id).readyState === 1;
  const target = (s) => (s.targetRole === "host" ? hostId : s.targetId);
  function notify(session, force = false) {
    const id = target(session);
    if (!session.direct || !capable(id)) return;
    const now = Date.now();
    if (id !== hostId) {
      if (force) send(sockets.get(id), { type: "direct-offer", uploadId: session.uploadId });
      return;
    }
    if (!force && now - (session.reportedAt ?? 0) < 180) return;
    session.reportedAt = now;
    send(sockets.get(id), {
      type: "direct-progress",
      uploadId: session.uploadId,
      senderId: session.senderId,
      name:
        session.files.length === 1
          ? session.files[0].originalName
          : session.files.length + " files",
      total: session.files.reduce((sum, f) => sum + f.bytes, 0),
      received: session.received ?? 0,
      private: session.encrypted,
    });
  }
  function ready(socket, sender, msg) {
    if (socket !== sockets.get(sender.id)) return;
    socket.direct = msg.version === 1;
    send(socket, { type: "direct-ready", version: socket.direct ? 1 : 0 });
    if (!socket.direct) return;
    for (const s of sessions.values()) {
      if (
        s.status === "active" &&
        target(s) === sender.id &&
        Date.now() - Date.parse(s.updatedAt) < 300000
      )
        notify(s, true);
    }
    for (const record of history.slice(-100)) {
      if (
        !record.restored &&
        record.direct &&
        record.targetRole === "client" &&
        record.targetId === sender.id &&
        !record.delivered &&
        Date.now() - Date.parse(record.receivedAt) < 86400000
      )
        notify(record, true);
    }
  }
  fastify.post("/api/direct/read", async (request, reply) => {
    const { uploadId, fileIndex, chunkIndex, ack } = request.body ?? {};
    const completed = history.find((u) => u.uploadId === uploadId);
    const s = completed ?? sessions.get(uploadId);
    const device = request.clientSession?.device.id;
    if (
      !device ||
      !s?.direct ||
      s.targetRole !== "client" ||
      s.targetId !== device
    )
      return reply.code(403).send({ error: "Direct transfer unavailable for this device." });
    if (!capable(device))
      return reply.code(503).send({ error: "Waiting for the recipient to reconnect." });
    if (ack === true && completed) {
      if (!completed.delivered && sockets.has(completed.senderId)) {
        send(sockets.get(completed.senderId), { type: "direct-saved", uploadId });
      }
      completed.delivered = true;
      return { ok: true };
    }
    if (chunkIndex === undefined) {
      return {
        senderId: s.senderId,
        senderName: s.senderName,
        chunkSize: s.chunkSize,
        files: s.files.map((f) => ({
          relativePath: f.relativePath,
          bytes: f.bytes,
          sha256: completed ? f.sha256 : undefined,
        })),
      };
    }
    const file = s.files[fileIndex];
    if (
      !Number.isSafeInteger(fileIndex) ||
      !file ||
      !Number.isSafeInteger(chunkIndex) ||
      chunkIndex < 0 ||
      chunkIndex >= Math.ceil(file.bytes / s.chunkSize)
    )
      return reply.code(400).send({ error: "Invalid transfer range." });
    if (!completed && !file.uploadedChunks.has(chunkIndex))
      return reply.code(202).send({ waiting: true });
    const start = chunkIndex * s.chunkSize;
    const bytes = Math.min(file.bytes - start, s.chunkSize);
    const dest = join(inbox, completed ? s.folder : s.folderName, file.relativePath);
    const fd = await (completed
      ? open(dest, "r")
      : open(stagingPath(s, fileIndex), "r").catch((e) => {
          if (e.code !== "ENOENT") throw e;
          return open(dest, "r");
        }));
    try {
      const data = Buffer.allocUnsafe(bytes);
      let cursor = 0;
      while (cursor < bytes) {
        const { bytesRead } = await fd.read(data, cursor, bytes - cursor, start + cursor);
        if (!bytesRead) throw new Error("Unexpected end of file.");
        cursor += bytesRead;
      }
      if (request.clientSession.revoked?.signal.aborted)
        return reply.code(403).send({ error: "Revoked" });
      return reply.type("application/octet-stream").send(data);
    } finally {
      await fd.close();
    }
  });
  return {
    ready,
    notify,
    negotiate: (sender, recipient) => sender !== recipient && capable(sender) && capable(recipient),
  };
}
