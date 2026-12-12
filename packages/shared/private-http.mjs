import {
  decodePrivateBytes, encodePrivateBytes, openPrivateRecord, openPrivateStream,
  privateRecordKey, sealPrivateRecord, sealPrivateStream,
} from "./private-record.mjs";

export const privateMediaType = "application/x-nearshare-private";
export const privateProofHeader = "x-nearshare-private-proof";
export const privateBodyTypeHeader = "x-nearshare-private-body-type";
export const privateLengthHeader = "x-nearshare-private-length";
export const privateMetaHeader = "x-nearshare-private-meta";
export const privateProofWindow = 60_000;

const text = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true });
const associated = (...parts) => text.encode(JSON.stringify(parts));
const empty = new Uint8Array();

function proofContext(request, timestamp) {
  return associated(request.method, request.target, request.bodyType, timestamp);
}

export function protectHttpRequest(sessionKey, request, data, timestamp = Date.now()) {
  const record = sealPrivateRecord(privateRecordKey(sessionKey, "HTTP request proof"), proofContext(request, timestamp), empty);
  const proof = `${timestamp}.${encodePrivateBytes(record)}`;
  const body = data === undefined ? undefined
    : sealPrivateRecord(privateRecordKey(sessionKey, "HTTP request body"), associated(proof), data);
  return { proof, body };
}

export function verifyHttpRequest(sessionKey, request, proof, now = Date.now()) {
  if (typeof proof !== "string" || !/^\d{13}\.[A-Za-z0-9_-]{54}$/.test(proof)) return false;
  const [time, encoded] = proof.split(".");
  const timestamp = Number(time);
  if (Math.abs(now - timestamp) > privateProofWindow) return false;
  try {
    const record = decodePrivateBytes(encoded);
    if (encodePrivateBytes(record) !== encoded) return false;
    return openPrivateRecord(privateRecordKey(sessionKey, "HTTP request proof"), proofContext(request, timestamp), record).length === 0;
  } catch {
    return false;
  }
}

export function openHttpRequestBody(sessionKey, proof, body) {
  return openPrivateRecord(privateRecordKey(sessionKey, "HTTP request body"), associated(proof), body);
}

export function protectHttpResponse(sessionKey, proof, { bytes, status, type }, chunks) {
  const context = associated(proof, status, bytes);
  const metadata = sealPrivateRecord(privateRecordKey(sessionKey, "HTTP response metadata"), context, text.encode(type));
  return {
    metadata: encodePrivateBytes(metadata),
    stream: sealPrivateStream(privateRecordKey(sessionKey, "HTTP response stream"), context, bytes, chunks),
  };
}

export function openHttpResponse(sessionKey, proof, { bytes, status, metadata }, chunks) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || typeof metadata !== "string" || metadata.length > 2048) {
    throw new Error("The host did not send an authenticated Private response.");
  }
  const context = associated(proof, status, bytes);
  const type = utf8.decode(openPrivateRecord(privateRecordKey(sessionKey, "HTTP response metadata"), context, decodePrivateBytes(metadata)));
  return { type, stream: openPrivateStream(privateRecordKey(sessionKey, "HTTP response stream"), context, bytes, chunks) };
}
