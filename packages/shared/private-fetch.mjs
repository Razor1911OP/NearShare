import {
  openHttpResponse, privateBodyTypeHeader, privateLengthHeader, privateMediaType,
  privateMetaHeader, privateProofHeader, protectHttpRequest,
} from "./private-http.mjs";
import { maxPrivateRecordBytes } from "./private-record.mjs";

export class UnverifiedPrivateResponse extends Error {
  constructor(status, cause) {
    super("Could not verify the Private response.", { cause });
    this.status = status;
  }
}

async function* readBody(body) {
  if (!body) return;
  const reader = body.getReader();
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) return;
      yield result.value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function privateFetch(url, init, { token, sessionKey }) {
  const headers = new Headers(init.headers);
  const method = (init.method ?? "GET").toUpperCase();
  const { pathname, search } = new URL(url, globalThis.location?.href);
  const bodyType = init.body == null ? "" : headers.get("Content-Type");
  if (init.body != null && !["application/json", "application/octet-stream"].includes(bodyType)) {
    throw new Error("Private uploads must use the resumable transfer API.");
  }
  if (init.body instanceof Blob && init.body.size > maxPrivateRecordBytes) throw new Error("Private request exceeds the chunk size.");
  const data = bodyType ? new Uint8Array(await new Response(init.body).arrayBuffer()) : undefined;
  const { proof, body } = protectHttpRequest(sessionKey, { method, target: pathname + search, bodyType }, data);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set(privateProofHeader, proof);
  if (bodyType) {
    headers.set(privateBodyTypeHeader, bodyType);
    headers.set("Content-Type", privateMediaType);
  } else {
    headers.delete("Content-Type");
  }
  const response = await fetch(url, { ...init, method, headers, body, redirect: "error", cache: "no-store" });
  const length = response.headers.get(privateLengthHeader);
  const bytes = length === null ? NaN : Number(length);
  let decoded;
  try {
    decoded = openHttpResponse(sessionKey, proof, {
      bytes, status: response.status, metadata: response.headers.get(privateMetaHeader),
    }, readBody(response.body));
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw new UnverifiedPrivateResponse(response.status, error);
  }
  return new Response(new ReadableStream({
    async pull(controller) {
      const next = await decoded.stream.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() { await decoded.stream.return(); },
  }), {
    status: response.status,
    headers: { "Content-Type": decoded.type, "Content-Length": String(bytes) },
  });
}
