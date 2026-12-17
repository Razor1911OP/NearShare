import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { app, dialog, ipcMain } from "electron";
import { registerInbox } from "./inbox.mjs";
import { registerStorage } from "./storage.mjs";

async function verifyStorage() {
  const root = await mkdtemp(join(tmpdir(), "nearshare-storage-check-"));
  const profile = join(root, "profile");
  const first = join(root, "first");
  const second = join(root, "second");
  for (const path of [profile, first, second]) await mkdir(path);
  app.setPath("userData", profile);
  await app.whenReady();

  const handlers = new Map();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  let selection = second;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selection] });

  try {
    const identity = {};
    const requireLocalWindow = (event) => assert.equal(event, identity);
    const storage = registerStorage({ origin: "test", requireLocalWindow, defaultFolder: first, getWindow: () => undefined });
    registerInbox({ origin: "test", requireLocalWindow, storage });
    const config = (op, value) => handlers.get("nearshare:storage")(identity, op, value);
    const action = (input) => handlers.get("nearshare:inbox")(identity, input);

    const initial = await config("status");
    assert.equal(initial.path, first);
    assert.ok(initial.free > 0);
    await writeFile(join(first, "existing.txt"), "Existing user file");
    selection = parse(first).root;
    await assert.rejects(config("change"), /drive-root/);
    selection = second;

    const transfer = randomUUID();
    const bytes = Buffer.from("A verified resume in the original folder");
    const relativePath = "Nested/test.txt";
    const file = { uploadId: transfer, relativePath, size: bytes.length };
    const prepare = (id, size) => action({ op: "prepare-receive", uploadId: id, files: [{ relativePath, bytes: size }] });
    await prepare(transfer, bytes.length);
    await assert.rejects(config("change"), /active transfers/);
    assert.equal((await action({ ...file, op: "begin" })).offset, 0);
    await action({ ...file, op: "write", offset: 0, bytes: bytes.subarray(0, 12) });
    await action({ op: "end-receive", uploadId: transfer });
    assert.equal((await config("change")).path, second);
    await prepare(transfer, bytes.length);
    assert.equal((await action({ ...file, op: "begin" })).offset, 12);
    await action({ ...file, op: "write", offset: 12, bytes: bytes.subarray(12) });
    await action({ ...file, op: "finish", sha256: createHash("sha256").update(bytes).digest("hex") });
    await action({ op: "end-receive", uploadId: transfer });
    assert.deepEqual(await readFile(join(first, transfer, relativePath)), bytes);
    assert.equal(await readFile(join(first, "existing.txt"), "utf8"), "Existing user file");
    assert.ok((await action({ op: "list" })).files.some((row) => row.uploadId === transfer));

    await assert.rejects(prepare(randomUUID(), Number.MAX_SAFE_INTEGER), /free space|FAT32/);
    const next = randomUUID();
    await prepare(next, 0);
    assert.equal(await storage.folderFor(next), second);
    await action({ op: "end-receive", uploadId: next });
    assert.equal((await config("ask", true)).ask, true);
    selection = first;
    const another = randomUUID();
    await prepare(another, 0);
    assert.equal(await storage.folderFor(another), first);
    await action({ op: "end-receive", uploadId: another });
    assert.equal((await config("reset")).path, first);
    console.log("PASS: Windows storage validates folders and space, locks changes while receiving and resumes in the original inbox.");
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

void verifyStorage().catch((error) => {
  console.error(error);
  app.exit(1);
});
