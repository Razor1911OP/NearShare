import { safePath } from "./paths.mjs";
import { sha256 } from "./hash";
import type { HostUpload } from "./protocol";

const RESUME_KEY_PREFIX = "ns.upload.resume.";
const PARALLEL_CHUNKS = 4;
const MAX_ATTEMPTS = 5;
const MIB = 1024 * 1024;

export interface NativeUploadFile {
  name: string;
  size: number;
  type: string;
  lastModified: number;
  slice(start: number, end: number): Promise<Blob>;
  digest(): Promise<string>;
  release?(): Promise<void>;
}

export interface StagedFile {
  file: File | NativeUploadFile;
  relativePath?: string;
  sourceUri?: string;
}

export interface UploadProgress {
  progress: number; // 0..1
  bps: number;
  uploadedBytes: number;
  totalBytes: number;
}

interface StartBody {
  direct?: boolean;
  ok?: boolean;
  error?: string;
  uploadId: string;
  chunkSize?: number;
  resumed?: boolean;
  files?: { totalChunks?: number; uploadedChunks?: number[] }[];
}

function hashString(input: string) {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h) ^ input.charCodeAt(i);
  return (h >>> 0).toString(16);
}

function makeResumeKey(deviceId: string, targetId: string, files: StagedFile[]) {
  const base = files
    .map(
      (e) =>
        `${e.relativePath || e.file.name}:${e.file.size}:${e.file.lastModified}:${e.file.type || "application/octet-stream"}`,
    )
    .join("|");
  return `${RESUME_KEY_PREFIX}${deviceId}:${targetId}:${hashString(base)}`;
}

function uploadedBytesFor(fileSize: number, chunkSize: number, total: number, done: Set<number>) {
  if (fileSize <= 0) return 0;
  let bytes = 0;
  for (let i = 0; i < total; i++) {
    if (!done.has(i)) continue;
    bytes += Math.max(0, Math.min((i + 1) * chunkSize, fileSize) - i * chunkSize);
  }
  return bytes;
}

async function transferRequest<T extends { ok?: boolean; error?: string }>(
  fetcher: typeof fetch,
  url: string,
  options: RequestInit,
  timeout: number,
  cancellation?: AbortSignal,
): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    cancellation?.throwIfAborted();
    let status: number | undefined;
    try {
      const deadline = AbortSignal.timeout(timeout);
      const signal = cancellation ? AbortSignal.any([deadline, cancellation]) : deadline;
      const res = await fetcher(url, { ...options, signal });
      status = res.status;
      const body = (await res.json().catch(() => undefined)) as T | undefined;
      if (!body) throw new Error(`Unexpected transfer response (${status})`);
      if (!res.ok || body.ok === false)
        throw new Error(body.error || `Transfer request failed (${status})`);
      return body;
    } catch (err) {
      lastErr = err;
      cancellation?.throwIfAborted();
      if (
        status === 507 ||
        (status !== undefined && status < 500 && status !== 408 && status !== 429)
      )
        throw err;
      if (attempt + 1 < MAX_ATTEMPTS) {
        await new Promise((resolve) =>
          setTimeout(resolve, 300 * 2 ** attempt + Math.random() * 200),
        );
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Transfer request failed");
}

/**
 * Resumable, parallel chunk-stream upload against the NearShare host.
 * Ported from the reference implementation, typed and framework-free.
 */
export async function uploadFiles(opts: {
  apiUrl: (path: string) => string;
  fetcher?: typeof fetch;
  staged: StagedFile[];
  senderId: string;
  senderName: string;
  targetId?: string;
  note?: string;
  recovery?: { uploadId: string };
  direct?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: "verifying" | "finalizing") => void;
  onSession?: (uploadId: string, direct: boolean) => void;
  onProgress?: (p: UploadProgress) => void;
}): Promise<HostUpload> {
  const { apiUrl, fetcher = fetch, senderId, senderName, note = "", onProgress } = opts;
  const staged = opts.staged.map((entry) => ({
    ...entry,
    relativePath: safePath(entry.relativePath || entry.file.name),
  }));
  if (!staged.length) throw new Error("No files selected");

  const effectiveTarget = !opts.targetId || opts.targetId === "host" ? "" : opts.targetId;
  const totalBytes = staged.reduce((s, e) => s + e.file.size, 0);
  const resumeKey = makeResumeKey(senderId, apiUrl(effectiveTarget || "host"), staged);
  const legacyResumeKey = makeResumeKey(senderId, effectiveTarget || "host", opts.staged);
  let remembered = "";
  try {
    remembered = localStorage.getItem(resumeKey) ?? localStorage.getItem(legacyResumeKey) ?? "";
  } catch {
    /* ignore */
  }

  // Tune the next session to roughly one quarter second per chunk. The size
  // never changes under a persisted range map or during a resume.
  const speedKey = "ns.transfer.bps." + apiUrl("/api");
  const ceiling = staged.some(({ file }) => !(file instanceof Blob)) ? 4 * MIB : 8 * MIB;
  let preferred = totalBytes >= 512 * MIB ? ceiling : 0;
  if (opts.direct && totalBytes >= 16 * MIB) {
    let recent = 0;
    try {
      recent = Number(sessionStorage.getItem(speedKey));
    } catch {}
    if (Number.isFinite(recent) && recent > 0) {
      preferred = Math.max(256 * 1024, Math.min(ceiling, 2 ** Math.round(Math.log2(recent / 4))));
    }
  }
  opts.signal?.throwIfAborted();
  const startRes = await fetcher(apiUrl("/api/upload/session/start"), {
    signal: opts.signal
      ? AbortSignal.any([opts.signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      direct: opts.direct,
      senderId,
      senderName,
      targetId: effectiveTarget,
      note,
      resumeUploadId: opts.recovery?.uploadId || remembered,
      ...(opts.recovery ? { recover: true } : {}),
      ...(preferred ? { preferredChunkSize: preferred } : {}),
      files: staged.map((e) => ({
        name: e.file.name,
        relativePath: e.relativePath || e.file.name,
        size: e.file.size,
        type: e.file.type || "application/octet-stream",
        lastModified: e.file.lastModified || 0,
      })),
    }),
  });

  const start = (await startRes.json().catch(() => ({}))) as StartBody;
  if (!startRes.ok || start.ok === false) {
    throw new Error(start.error || `Session start failed (${startRes.status})`);
  }

  const uploadId = start.uploadId;
  if (!uploadId) throw new Error("Host returned no upload session.");
  opts.onSession?.(uploadId, Boolean(start.direct));
  const chunkSize = Number(start.chunkSize) || 1024 * 1024;
  const remote = start.files ?? [];
  try {
    localStorage.setItem(resumeKey, uploadId);
  } catch {
    /* ignore */
  }

  let uploadedBytes = 0;
  const perFile = staged.map((e, i) => {
    const meta = remote[i] ?? {};
    const totalChunks = Number(meta.totalChunks) || Math.max(1, Math.ceil(e.file.size / chunkSize));
    const done = new Set((meta.uploadedChunks ?? []).filter((n) => Number.isInteger(n) && n >= 0));
    uploadedBytes += uploadedBytesFor(e.file.size, chunkSize, totalChunks, done);
    return { totalChunks, done };
  });

  const startedAt = Date.now();
  const baseline = uploadedBytes;
  let lastReport = 0;
  let lastTick = startedAt;
  let lastBytes = uploadedBytes;
  let bps = 0;

  const emit = (delta: number) => {
    uploadedBytes += delta;
    const now = Date.now();
    const dt = now - lastTick;
    if (dt >= 250 || delta === 0) {
      const instant = ((uploadedBytes - lastBytes) * 1000) / Math.max(1, dt);
      bps = bps > 0 ? bps * 0.7 + instant * 0.3 : instant;
      lastTick = now;
      lastBytes = uploadedBytes;
    }
    if (now - lastReport < 100 && delta !== 0 && uploadedBytes !== totalBytes) return;
    lastReport = now;
    const avg = ((uploadedBytes - baseline) * 1000) / Math.max(1, now - startedAt);
    if (uploadedBytes === totalBytes) opts.onPhase?.("verifying");
    onProgress?.({
      progress: totalBytes > 0 ? Math.min(1, uploadedBytes / totalBytes) : 0,
      bps: bps > 0 ? bps : avg,
      uploadedBytes,
      totalBytes,
    });
  };
  emit(0);

  const sha256s: string[] = [];
  // Share the same request budget between files. Each lane advances independently.
  const lanes = start.direct ? Math.min(staged.length, 2) : 1;
  const permits = staged.some(({ file }) => !(file instanceof Blob)) ? 2 : PARALLEL_CHUNKS;
  const cancel = new AbortController();
  const transferSignal = opts.signal
    ? AbortSignal.any([cancel.signal, opts.signal])
    : cancel.signal;
  let nextFile = 0;
  const tasks = Array.from({ length: lanes }, async () => {
    while (nextFile < staged.length) {
      transferSignal.throwIfAborted();
      const fileIndex = nextFile++;
      const file = staged[fileIndex]!.file;
      const { totalChunks, done } = perFile[fileIndex]!;
      const pending: number[] = [];
      for (let c = 0; c < totalChunks; c++) if (!done.has(c)) pending.push(c);
      const digest = file instanceof Blob ? sha256(file, transferSignal) : file.digest();
      void digest.catch((error) => cancel.abort(error));
      let cursor = 0;
      const workers = Array.from(
        { length: Math.min(Math.floor(permits / lanes), pending.length) },
        async () => {
          try {
            while (cursor < pending.length) {
              transferSignal.throwIfAborted();
              const chunkIndex = pending[cursor++]!;
              const startByte = chunkIndex * chunkSize;
              const blob = await file.slice(startByte, Math.min(startByte + chunkSize, file.size));
              await transferRequest(
                fetcher,
                apiUrl(
                  `/api/upload/session/${encodeURIComponent(uploadId)}/chunk?fileIndex=${fileIndex}&chunkIndex=${chunkIndex}`,
                ),
                {
                  method: "PUT",
                  headers: { "Content-Type": "application/octet-stream" },
                  body: blob,
                },
                180_000,
                transferSignal,
              );
              emit(blob.size);
            }
          } catch (error) {
            cancel.abort(error);
            throw error;
          }
        },
      );
      const settled = await Promise.allSettled([digest, ...workers]);
      const failure = settled.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      sha256s[fileIndex] = await digest;
    }
  });
  const outcomes = await Promise.allSettled(tasks);
  const failed = outcomes.find((t) => t.status === "rejected");
  if (failed) throw failed.reason;

  transferSignal.throwIfAborted();
  if (start.direct && uploadedBytes - baseline >= 16 * MIB) {
    try {
      sessionStorage.setItem(
        speedKey,
        String(((uploadedBytes - baseline) * 1000) / Math.max(1, Date.now() - startedAt)),
      );
    } catch {}
  }
  opts.onPhase?.("finalizing");
  const complete = await transferRequest<{ ok?: boolean; error?: string; upload?: HostUpload }>(
    fetcher,
    apiUrl(`/api/upload/session/${encodeURIComponent(uploadId)}/complete`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha256s }),
    },
    600_000,
  );
  if (!complete.upload || complete.upload.files.length !== staged.length) {
    throw new Error("Host returned an incomplete transfer record.");
  }
  for (const [index, entry] of staged.entries()) {
    const saved = complete.upload.files[index];
    if (!saved || saved.bytes !== entry.file.size || saved.sha256 !== sha256s[index]) {
      throw new Error(`Integrity check failed for ${entry.file.name}`);
    }
  }
  try {
    localStorage.removeItem(resumeKey);
    localStorage.removeItem(legacyResumeKey);
  } catch {
    /* ignore */
  }
  return { ...complete.upload, verified: true };
}
