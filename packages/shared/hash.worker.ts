import { createSHA256 } from "hash-wasm";

self.onmessage = async ({ data: file }: MessageEvent<Blob>) => {
  try {
    const hash = await createSHA256();
    const chunkSize = 4 * 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      hash.update(new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer()));
    }
    self.postMessage({ digest: hash.digest("hex") });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
