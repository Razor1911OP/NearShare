import { Capacitor, registerPlugin } from "@capacitor/core";
import { toast } from "sonner";
import { safePath } from "@nearshare/shared/paths";
import { authorizedFetch, clientSession } from "../nearshare/client-session";
import { nativeTransfer } from "../nearshare/native-network";
import { apiUrl } from "../nearshare/server-url";
import { useNearShare } from "../nearshare/store";
import type { HostMessage } from "@nearshare/shared/protocol";

type Action = NonNullable<Window["nearShareDesktop"]>["inbox"];
const android = registerPlugin<{ action: Action }>("NearShareInbox");
export const nativeInbox = () =>
  typeof window !== "undefined" &&
  Boolean(window.nearShareDesktop?.inbox || Capacitor.isPluginAvailable("NearShareInbox"));
export const inboxAction: Action = (options) =>
  window.nearShareDesktop?.inbox(options) ?? android.action(options);
export const canDirect = () => {
  try {
    return nativeInbox() && localStorage.getItem("ns-direct") !== "off";
  } catch {
    return false;
  }
};
const active = new Set<string>();
const samples = new Map<string, { at: number; received: number }>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type IncomingFile = { relativePath: string; bytes: number; sha256?: string };
type Detail = { senderId: string; files: IncomingFile[]; chunkSize: number };

export function showProgress(msg: HostMessage, local = false) {
  if (!msg.uploadId || msg.total === undefined || msg.received === undefined) return;
  const id = local ? "save-" + msg.uploadId : msg.uploadId;
  const now = performance.now(),
    sample = samples.get(id);
  if (sample && now - sample.at < 150 && msg.received !== msg.total) return;
  const rate = sample
    ? ((msg.received - sample.received) * 8) / (1000 * Math.max(1, now - sample.at))
    : 0;
  samples.set(id, { at: now, received: msg.received });
  if (msg.received >= msg.total) samples.delete(id);
  useNearShare
    .getState()
    .upsertTransfer({
      id,
      bytes: msg.total,
      phase: msg.received >= msg.total ? "verifying" : "receiving",
      progress: msg.total ? msg.received / msg.total : 0,
      fileName: msg.name ?? "Incoming files",
      state: "active",
      direction: "in",
      deviceId: msg.senderId ?? "host",
      speedMbps: Math.max(0, Math.round(rate * 10) / 10),
      direct: true,
      verified: false,
      encryption: msg.private ? "Private" : "LAN",
    });
}

async function append(data: Uint8Array, params: Record<string, unknown>, offset: number) {
  if (window.nearShareDesktop) return inboxAction({ ...params, op: "write", bytes: data, offset });
  // Bound bridge messages independently of the negotiated chunk size.
  for (let i = 0; i < data.length; i += 1048576) {
    const block = data.subarray(i, i + 1048576);
    await inboxAction({ ...params, op: "write", base64: encodeBase64(block), offset: offset + i });
  }
}

function encodeBase64(block: Uint8Array & { toBase64?(): string }) {
  if (typeof block.toBase64 === "function") return block.toBase64();
  let binary = "";
  for (let i = 0; i < block.length; i += 32768)
    binary += String.fromCharCode(...block.subarray(i, i + 32768));
  return btoa(binary);
}

export async function receiveDirect(uploadId: string, base: string) {
  if (!canDirect() || active.has(uploadId)) return;
  const session = clientSession(base);
  if (!session) return;
  active.add(uploadId);
  let prepared = false;
  let stop: (() => void) | undefined;
  const localId = "save-" + uploadId;
  const current = () => {
    if (session !== clientSession(base)) throw Error("This session ended.");
  };
  async function read<T>(fields: object, consume: (response: Response) => Promise<T>) {
    const limit = Date.now() + 120000;
    let retry = 0;
    while (Date.now() < limit) {
      current();
      const response = await authorizedFetch(base, apiUrl("/api/direct/read", base), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId, ...fields }),
        signal: AbortSignal.timeout(Math.min(30000, Math.max(1, limit - Date.now()))),
      }).catch(() => null);
      if (response?.status === 200) {
        try {
          return await consume(response);
        } catch {
          // Retry the same response before writing any bytes from it.
        }
      }
      await response?.body?.cancel().catch(() => {});
      if (
        response &&
        response.status >= 400 &&
        response.status < 500 &&
        ![408, 429].includes(response.status)
      )
        throw Error("Direct access ended.");
      await sleep(
        response?.status === 202 ? Math.min(500, 50 * ++retry) : Math.min(4000, 200 * 2 ** ++retry),
      );
    }
    throw Error("Transfer paused. Reconnect or resume on the sender.");
  }
  const metadata = () => read<Detail>({}, (response) => response.json());
  try {
    while (active.size > 2 && [...active].indexOf(uploadId) > 1) {
      await sleep(200);
      current();
    }
    stop = await nativeTransfer();
    const info = await metadata();
    if (
      !Number.isSafeInteger(info.chunkSize) ||
      info.chunkSize < 65536 ||
      info.chunkSize > 8388608 ||
      !info.files.length ||
      info.files.length > 10000 ||
      info.files.some(
        (f) =>
          !Number.isSafeInteger(f.bytes) ||
          f.bytes < 0 ||
          safePath(f.relativePath) !== f.relativePath,
      )
    )
      throw Error("Invalid incoming transfer.");
    const total = info.files.reduce((n, f) => n + f.bytes, 0);
    if (!Number.isSafeInteger(total)) throw Error("Invalid incoming transfer size.");
    if (window.nearShareDesktop?.storage || Capacitor.isPluginAvailable("NearShareInboxStorage")) {
      await inboxAction({ op: "prepare-receive", uploadId, files: info.files });
      prepared = true;
    }
    let received = 0;
    const report = () =>
      showProgress(
        {
          type: "direct-progress",
          uploadId,
          senderId: info.senderId,
          total,
          received,
          name:
            info.files.length === 1 ? info.files[0]!.relativePath : info.files.length + " files",
          private: Boolean(session.sessionKey),
        },
        true,
      );
    report();
    const pending = [];
    for (const [fileIndex, file] of info.files.entries()) {
      const args = { uploadId, relativePath: file.relativePath, size: file.bytes };
      const state = await inboxAction({ ...args, op: "begin", sha256: file.sha256 });
      if (state.done) {
        received += file.bytes;
        report();
        continue;
      }
      pending.push({ args, fileIndex });
      let offset = state.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.bytes)
        throw Error("Invalid saved range.");
      received += offset;
      while (offset < file.bytes) {
        const chunkIndex = Math.floor(offset / info.chunkSize);
        const length = Math.min(info.chunkSize, file.bytes - chunkIndex * info.chunkSize);
        const bytes = await read({ fileIndex, chunkIndex }, async (response) => {
          if (Number(response.headers.get("Content-Length")) !== length)
            throw Error("Unexpected Direct range.");
          const body = await response.arrayBuffer();
          if (body.byteLength !== length) throw Error("Incomplete Direct range.");
          return new Uint8Array(body);
        });
        current();
        const tail = bytes.subarray(offset % info.chunkSize);
        await append(tail, args, offset);
        offset += tail.length;
        received += tail.length;
        report();
      }
    }
    let result = info;
    const deadline = Date.now() + 600000;
    while (!result.files[0]?.sha256 && Date.now() < deadline) {
      await sleep(250);
      result = await metadata();
    }
    for (const { args, fileIndex } of pending) {
      current();
      const file = result.files[fileIndex];
      if (file?.relativePath !== args.relativePath || !file?.sha256)
        throw Error("Sender has not verified this file.");
      await inboxAction({ ...args, op: "finish", sha256: file.sha256 });
    }
    useNearShare.setState((s) => ({ transfers: s.transfers.filter((t) => t.id !== localId) }));
    window.dispatchEvent(new Event("nearshare:inbox"));
    toast.success("Saved and verified in your NearShare inbox");
    await authorizedFetch(base, apiUrl("/api/direct/read", base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId, ack: true }),
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => response.arrayBuffer())
      .catch(() => {});
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Direct receive paused";
    useNearShare.getState().patchTransfer(localId, { state: "failed", error: reason });
    if (session === clientSession(base))
      toast.error(reason + " You can also save the file from the host inbox.");
  } finally {
    if (prepared) await inboxAction({ op: "end-receive", uploadId }).catch(() => {});
    stop?.();
    active.delete(uploadId);
    samples.delete(localId);
  }
}
