import { stageInboxFile } from "./inbox-file.mjs";
import { readFile, writeFile, unlink, rename, mkdir, lstat, realpath } from "node:fs/promises";
import { join, basename, dirname, sep, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { safePath } from "@nearshare/shared/paths";

const busy = new Set();
async function checked(root, relative, create = false) {
  if (
    typeof relative !== "string" ||
    safePath(relative) !== relative ||
    /^(\.nearshare-trash|\.chunks|\.session\.json(?:\.tmp)?)(\/|$)/i.test(relative) ||
    relative
      .split("/")
      .some((s) => /[. ]$/.test(s) || /^(con|nul|prn|aux|lpt[1-9]|com[1-9])(\.|$)/i.test(s))
  )
    throw Error("Invalid or reserved file name.");
  const target = resolve(root, relative);
  if (!target.startsWith(root + sep)) throw Error("Invalid inbox path.");
  let dir = root;
  for (const segment of relative.split("/").slice(0, -1)) {
    dir = join(dir, segment);
    if (create)
      await mkdir(dir).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error("Invalid subfolder.");
  }
  return target;
}

// Only the loopback admin route can edit the archive, never a paired client.
export function registerInbox(fastify, inbox, history) {
  fastify.post("/api/admin/inbox", { bodyLimit: 16384 }, async (request, reply) => {
    const { op, uploadId, relativePath, next } = request.body ?? {};
    const record = history.find((r) => r.uploadId === uploadId);
    const file = record?.files.find((f) => f.relativePath === relativePath);
    if (!file || !["move", "trash"].includes(op))
      return reply.code(404).send({ error: "Inbox file unavailable." });
    if (
      busy.has(uploadId) ||
      (record.direct &&
        record.targetRole === "client" &&
        !record.delivered &&
        !record.restored &&
        Date.now() - Date.parse(record.receivedAt) < 600000)
    )
      return reply
        .code(409)
        .send({ error: "Wait for the receiver to finish saving this transfer." });
    busy.add(uploadId);
    try {
      const base = await realpath(inbox);
      const root = join(base, record.folder);
      if ((await lstat(root)).isSymbolicLink()) throw Error("Invalid inbox directory.");
      const source = await checked(root, relativePath);
      if (!(await lstat(source)).isFile()) throw Error("Only regular inbox files can be changed.");
      const manifest = join(root, ".session.json");
      const data = JSON.parse(await readFile(manifest, "utf8"));
      if (data.status !== "completed" || data.uploadId !== uploadId)
        throw Error("Inactive manifest.");
      const item = data.files.find((f) => f.relativePath === relativePath);
      if (!item) throw Error("File is no longer listed.");
      let dest;
      if (op === "move") {
        dest = await checked(root, next, true);
        item.originalName = basename(next);
        item.relativePath = next;
      } else {
        const trash = join(root, ".nearshare-trash");
        await mkdir(trash).catch((e) => {
          if (e.code !== "EEXIST") throw e;
        });
        if ((await lstat(trash)).isSymbolicLink()) throw Error("Invalid trash folder.");
        dest = join(trash, randomUUID());
        data.files = data.files.filter((f) => f !== item);
        (data.removed ??= []).push({ ...item, trash: basename(dest) });
      }
      const tmp = join(dirname(manifest), randomUUID() + ".tmp");
      await stageInboxFile(source, dest);
      try {
        await writeFile(tmp, JSON.stringify(data, null, 2), { flag: "wx", flush: true });
        await rename(tmp, manifest);
      } catch (error) {
        await unlink(dest);
        throw error;
      }
      if (op === "trash") {
        record.files = record.files.filter((f) => f !== file);
        record.fileCount = record.files.length;
        record.totalBytes -= file.bytes;
        if (!record.fileCount) history.splice(history.indexOf(record), 1);
      } else {
        file.originalName = item.originalName;
        file.relativePath = item.relativePath;
      }
      await unlink(source);
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({
        error:
          error.code === "EEXIST"
            ? "That name is already taken."
            : error.code
              ? "Unable to change this file. Check folder permissions and close any open copies."
              : error.message,
      });
    } finally {
      busy.delete(uploadId);
    }
  });
}
