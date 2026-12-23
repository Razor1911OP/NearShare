import { stageInboxFile } from "@nearshare/host/inbox-file";
import { ipcMain, nativeImage, shell } from "electron";
import { checkIncomingSpace } from "./storage.mjs";
import { join, dirname, resolve, sep, extname } from "node:path";
import {
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
  lstat,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { clientCleanup, markClientPartial } from "./client-cleanup.mjs";

const idPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function validate(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 2000 ||
    name
      .split("/")
      .some(
        (part) =>
          !part ||
          part.trim() !== part ||
          /[. ]$/.test(part) ||
          /[\\:*?"<>|\x00-\x1f]/.test(part) ||
          /^(con|nul|prn|aux|lpt[1-9]|com[1-9])(\.|$)/i.test(part),
      )
  )
    throw Error("Invalid file name.");
}
async function inside(root, name, create = false) {
  validate(name);
  let dir = root;
  for (const part of name.split("/").slice(0, -1)) {
    dir = join(dir, part);
    if (create)
      await mkdir(dir).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    const st = await lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw Error("Unsafe inbox path.");
  }
  const file = resolve(root, name);
  if (
    !file.startsWith(root + sep) ||
    (
      await lstat(file).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      })
    )?.isSymbolicLink()
  )
    throw Error("Invalid inbox file.");
  return file;
}
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function list(root) {
  const files = [];
  for (const id of await readdir(root, { withFileTypes: true })) {
    if (!id.isDirectory() || !idPattern.test(id.name)) continue;
    async function walk(dir, prefix) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path, prefix + entry.name + "/");
        if (entry.isFile()) {
          const info = await stat(path);
          files.push({
            uploadId: id.name,
            relativePath: prefix + entry.name,
            bytes: info.size,
            receivedAt: info.birthtime.toISOString(),
          });
        }
      }
    }
    await walk(join(root, id.name), "");
  }
  return files;
}
async function publish(source, dest) {
  // Never replace an existing file, even if a second request raced us.
  await stageInboxFile(source, dest);
  await unlink(source);
}

export function registerInbox({ origin, requireLocalWindow, storage, adminToken, hostOrigin = origin }) {
  const maintenance = !adminToken && clientCleanup(storage);
  const run = () => { if (maintenance) void maintenance({ automatic: true }).catch((error) => console.warn(error.message)); };
  run();
  const janitor = maintenance ? setInterval(run, 300_000).unref() : undefined;
  ipcMain.handle("nearshare:inbox", async (event, options) => {
    requireLocalWindow(event, origin);
    const { op, uploadId: id, relativePath: name, offset, bytes, sha256, next } = options;
    if (maintenance && op === "cleanup") return maintenance({ rules: options.rules, confirmed: options.confirmed === true });
    if (op === "list" && !adminToken) {
      const all = await Promise.all((await storage.receivedFolders()).map((folder) => list(folder).catch((error) => {
        if (!["ENOENT", "ENODEV", "ERROR_NOT_READY"].includes(error.code)) throw error;
        return [];
      })));
      return { files: [...new Map(all.flat().map((row) => [row.uploadId + "/" + row.relativePath, row])).values()] };
    }
    if (!idPattern.test(id)) throw Error("Invalid transfer.");
    if (!adminToken && op === "end-receive") {
      storage.finish(id);
      return {};
    }
    if (!adminToken && op === "prepare-receive") {
      const { files } = options;
      if (!Array.isArray(files) || !files.length || files.length > 10000) throw Error("Invalid incoming transfer.");
      for (const file of files) {
        validate(file.relativePath);
        if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) throw Error("Invalid file size.");
      }
      let bound = false;
      try {
        const selected = await storage.begin(id);
        bound = true;
        const folder = await realpath(selected);
        let needed = 0;
        let largest = 0;
        for (const file of files) {
          const current = await inside(folder, id + "/" + file.relativePath).then(stat).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return null;
          });
          // Completed files still have their size and digest checked in begin.
          if (current?.isFile() && current.size === file.bytes) continue;
          const partial = join(folder, ".partial", id, createHash("sha256").update(file.relativePath).digest("hex"));
          const offset = (await stat(partial).catch(() => null))?.size ?? 0;
          needed += Math.max(0, file.bytes - offset);
          largest = Math.max(largest, file.bytes);
        }
        if (!Number.isSafeInteger(needed)) throw Error("Invalid incoming transfer size.");
        await checkIncomingSpace(folder, needed, largest);
      } catch (error) {
        if (bound) storage.finish(id);
        throw error;
      }
      return {};
    }
    const root = await realpath(await storage.folderFor(id)).catch(() => {
      throw Error("The saved location is unavailable. Reconnect that drive or save a copy from the host.");
    });
    let prefix = id;
    if (adminToken) {
      const response = await fetch(hostOrigin + "/api/history", {
        headers: { Authorization: "Bearer " + adminToken },
        redirect: "error",
      });
      const record = (await response.json()).uploads.find((u) => u.uploadId === id);
      if (!record?.files.some((f) => f.relativePath === name)) throw Error("File unavailable.");
      prefix = record.folder;
    }
    const target = await inside(root, prefix + "/" + name, !adminToken && op === "begin");
    if (!adminToken && ["begin", "write", "finish"].includes(op)) {
      if (!Number.isSafeInteger(options.size) || options.size < 0)
        throw Error("Invalid file size.");
      const partial = await inside(
        root,
        ".partial/" + id + "/" + createHash("sha256").update(name).digest("hex"),
        op === "begin",
      );
      if (op === "begin") {
        const current = await stat(target).catch(() => null);
        if (current) {
          if (
            current.isFile() &&
            current.size === options.size &&
            sha256 &&
            (await digest(target)) === sha256
          )
            return { done: true };
          throw Error("A file with this name already exists.");
        }
        const handle = await open(partial, "a", 0o600);
        await handle.close();
        await markClientPartial(dirname(partial), id);
        const offset = (await stat(partial)).size;
        await checkIncomingSpace(root, options.size - offset, options.size);
        return { offset };
      }
      if (op === "write") {
        if (
          !(bytes instanceof Uint8Array) ||
          bytes.byteLength > 8 * 1024 ** 2 ||
          !Number.isSafeInteger(offset) ||
          offset + bytes.byteLength > options.size ||
          (await stat(partial)).size !== offset
        )
          throw Error("Invalid Direct range.");
        const handle = await open(partial, "a");
        try {
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
      } else {
        if ((await stat(partial)).size !== options.size)
          throw Error("Incoming file is incomplete. Reconnect to resume.");
        if ((await digest(partial)) !== sha256) {
          await unlink(partial);
          throw Error("Direct checksum mismatch. Save a verified copy from the host.");
        }
        await publish(partial, target);
      }
      return {};
    }
    if (!(await stat(target)).isFile()) throw Error("Not a file.");
    if (op === "reveal") shell.showItemInFolder(target);
    else if (op === "open") {
      if (
        !/\.(png|jpe?g|webp|gif|bmp|txt|pdf|mp[34]|m4a|wav|flac|mov|avi|webm|mkv|ogg)$/i.test(
          extname(target),
        )
      ) {
        shell.showItemInFolder(target);
        return {};
      }
      const error = await shell.openPath(target);
      if (error) throw Error(error);
    } else if (op === "thumbnail") {
      const image = await nativeImage.createThumbnailFromPath(target, { width: 128, height: 128 });
      return { image: image.toDataURL() };
    } else if (!adminToken && op === "trash") await shell.trashItem(target);
    else if (!adminToken && op === "move") {
      validate(next);
      await publish(target, await inside(root, id + "/" + next, true));
    } else throw Error("Unsupported inbox operation.");
    return {};
  });
  return () => { if (janitor) clearInterval(janitor); };
}
