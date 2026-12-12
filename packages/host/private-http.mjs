import { addAbortSignal, Readable } from "node:stream";
import {
  openHttpRequestBody, privateBodyTypeHeader, privateLengthHeader, privateMediaType, privateMetaHeader,
  privateProofHeader, privateProofWindow, protectHttpResponse, verifyHttpRequest,
} from "@nearshare/shared/private-http";
import { maxPrivateRecordBytes, privateRecordOverhead } from "@nearshare/shared/private-record";

const seen = new WeakMap();
const allowedTypes = new Set(["", "application/json", "application/octet-stream"]);

export function authenticatePrivateHttp(request, session) {
  const proof = request.headers[privateProofHeader];
  const bodyType = request.headers[privateBodyTypeHeader] ?? "";
  if (!allowedTypes.has(bodyType) || Boolean(bodyType) !== (request.headers["content-type"] === privateMediaType)) return false;
  if (!consumePrivateProof(session, { method: request.method, target: request.url, bodyType }, proof)) return false;
  request.privateHttp = {
    key: session.privateKey, proof, bodyType,
    signal: AbortSignal.any([session.revoked.signal, AbortSignal.timeout(Math.max(0, session.expiresAt - Date.now()))]),
  };
  return true;
}

export function consumePrivateProof(session, context, proof) {
  const now = Date.now();
  if (!verifyHttpRequest(session.privateKey, context, proof, now)) return false;
  let requests = seen.get(session);
  if (!requests) {
    requests = new Map();
    seen.set(session, requests);
  }
  for (const [previous, expiresAt] of requests) if (expiresAt < now) requests.delete(previous);
  if (requests.has(proof) || requests.size >= 4096) return false;
  requests.set(proof, Number(proof.slice(0, 13)) + privateProofWindow);
  return true;
}

export function registerPrivateHttp(fastify) {
  fastify.decorateRequest("privateHttp", null);
  fastify.decorateRequest("privateDownloadBytes", null);
  fastify.addContentTypeParser(privateMediaType, {
    parseAs: "buffer", bodyLimit: maxPrivateRecordBytes + privateRecordOverhead,
  }, (_request, body, done) => done(null, body));

  const parseJson = fastify.getDefaultJsonParser("error", "error");
  fastify.addHook("preValidation", async (request, reply) => {
    const exchange = request.privateHttp;
    if (!exchange) return;
    if (request.method === "HEAD") return reply.code(405).send({ ok: false, error: "Use GET for Private downloads." });
    if (!exchange.bodyType) {
      if (request.body !== undefined) return reply.code(400).send({ ok: false, error: "Unexpected Private request body." });
      return;
    }
    try {
      const plaintext = openHttpRequestBody(exchange.key, exchange.proof, request.body);
      const body = Buffer.from(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
      request.body = exchange.bodyType === "application/json"
        ? await new Promise((resolve, reject) => parseJson(request, body.toString("utf8"), (error, parsed) => error ? reject(error) : resolve(parsed)))
        : body;
    } catch {
      return reply.code(400).send({ ok: false, error: "Invalid Private request body." });
    }
  });

  fastify.addHook("onSend", async (request, reply, payload) => {
    const exchange = request.privateHttp;
    if (!exchange || request.method === "HEAD") return payload;
    const streaming = typeof payload?.pipe === "function";
    const body = streaming ? payload : [Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? "")];
    const bytes = streaming ? request.privateDownloadBytes : body[0].byteLength;
    const type = String(reply.getHeader("Content-Type") ?? "application/octet-stream");
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("Private response size is unavailable.");
    const { metadata, stream } = protectHttpResponse(exchange.key, exchange.proof, { bytes, status: reply.statusCode, type }, body);
    reply.removeHeader("Content-Length");
    reply.removeHeader("Content-Disposition");
    reply.type(privateMediaType);
    reply.header(privateLengthHeader, String(bytes));
    reply.header(privateMetaHeader, metadata);
    return addAbortSignal(exchange.signal, Readable.from(stream, { objectMode: false }));
  });
}
