import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, open, stat, unlink } from "node:fs/promises";

const unsupported = new Set(["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM", "EMLINK"]);

async function digest(path) {
  const hash = createHash("sha256");
  for await (const data of createReadStream(path)) hash.update(data);
  return hash.digest("hex");
}

// Caller commits its manifest before removing the original.
export async function stageInboxFile(source, destination, { linkFile = link } = {}) {
  try {
    await linkFile(source, destination);
    return;
  } catch (error) {
    if (!unsupported.has(error.code)) throw error;
  }
  // The exclusive open also reserves the name on FAT and SMB.
  const output = await open(destination, "wx", 0o600);
  const hashed = createHash("sha256");
  try {
    const start = await stat(source);
    for await (const data of createReadStream(source)) {
      hashed.update(data);
      await output.writeFile(data);
    }
    await output.sync();
    await output.close();
    const end = await stat(source);
    if (
      start.size !== end.size ||
      start.mtimeMs !== end.mtimeMs ||
      start.ino !== end.ino ||
      (await digest(destination)) !== hashed.digest("hex")
    ) {
      throw new Error("File changed during the move or the copied data could not be verified.");
    }
  } catch (error) {
    await output.close().catch(() => {});
    await unlink(destination).catch(() => {});
    throw error;
  }
}
