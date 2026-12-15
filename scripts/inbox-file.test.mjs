import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stageInboxFile } from "../packages/host/inbox-file.mjs";

test(
  "inbox fallback verifies the copied data and keeps the original",
  { timeout: 10000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "nearshare-inbox-copy-"));
    const source = join(root, "source.txt");
    const target = join(root, "target.txt");
    const linkFile = async () => {
      throw Object.assign(new Error("Hard links unavailable"), { code: "EXDEV" });
    };
    try {
      await writeFile(source, "nearshare fixture");
      await stageInboxFile(source, target, { linkFile });
      assert.equal(await readFile(target, "utf8"), "nearshare fixture");
      assert.equal(await readFile(source, "utf8"), "nearshare fixture");
      await assert.rejects(stageInboxFile(source, target, { linkFile }), { code: "EEXIST" });
      assert.equal(await readFile(target, "utf8"), "nearshare fixture");
    } finally {
      await unlink(source).catch(() => {});
      await unlink(target).catch(() => {});
      await rmdir(root);
    }
  },
);
