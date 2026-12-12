import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

const nonceSize = 24;
const tagSize = 16;
const overhead = nonceSize + tagSize;
export const privateRecordOverhead = overhead;
const utf8 = new TextEncoder();
export const maxPrivateRecordBytes = 8 * 1024 * 1024;

export function privateRecordKey(sessionKey, purpose) {
  const raw = Uint8Array.from(atob(sessionKey.replace(/-/g, "+").replace(/_/g, "/")), (byte) => byte.charCodeAt(0));
  if (raw.byteLength !== 64) throw new TypeError("Invalid OPAQUE session key.");
  return hkdf(sha256, raw, undefined, utf8.encode(`NearShare private record v1 / ${purpose}`), 32);
}

// Callers supply associated data identifying the transfer, file and record index.
export function sealPrivateRecord(key, associatedData, plaintext) {
  if (plaintext.byteLength > maxPrivateRecordBytes) throw new RangeError("Private record exceeds the chunk size.");
  const nonce = crypto.getRandomValues(new Uint8Array(nonceSize));
  const ciphertext = xchacha20poly1305(key, nonce, associatedData).encrypt(plaintext);
  const record = new Uint8Array(nonceSize + ciphertext.byteLength);
  record.set(nonce);
  record.set(ciphertext, nonceSize);
  return record;
}

export function openPrivateRecord(key, associatedData, record) {
  const plaintextSize = record.byteLength - overhead;
  if (plaintextSize < 0 || plaintextSize > maxPrivateRecordBytes) throw new RangeError("Invalid private record length.");
  const nonce = record.subarray(0, nonceSize);
  return xchacha20poly1305(key, nonce, associatedData).decrypt(record.subarray(nonceSize));
}

export function encodePrivateBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodePrivateBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("Invalid private message.");
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (byte) => byte.charCodeAt(0));
}

export function protectPairingReply(key, context, result) {
  return encodePrivateBytes(sealPrivateRecord(
    privateRecordKey(key, "host pairing reply"),
    utf8.encode(context),
    utf8.encode(JSON.stringify(result)),
  ));
}

export function openPairingReply(key, context, message) {
  return JSON.parse(new TextDecoder().decode(openPrivateRecord(
    privateRecordKey(key, "host pairing reply"),
    utf8.encode(context),
    decodePrivateBytes(message),
  )));
}

export function makeClaimProof(key, pending) {
  return encodePrivateBytes(sealPrivateRecord(
    privateRecordKey(key, "client approval proof"), utf8.encode(pending), new Uint8Array(),
  ));
}

export function verifyClaimProof(key, pending, proof) {
  if (typeof proof !== "string" || proof.length !== 54) return false;
  try {
    return openPrivateRecord(
      privateRecordKey(key, "client approval proof"), utf8.encode(pending), decodePrivateBytes(proof),
    ).length === 0;
  } catch {
    return false;
  }
}

function recordCount(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new RangeError("Invalid private stream size.");
  return Math.max(1, Math.ceil(bytes / maxPrivateRecordBytes));
}

async function* readRecords(chunks, sizes) {
  const planned = sizes[Symbol.iterator]();
  let { value: size, done } = planned.next();
  let record = done ? null : new Uint8Array(size);
  let offset = 0;
  for await (const chunk of chunks) {
    for (let cursor = 0; cursor < chunk.byteLength;) {
      if (!record) throw new Error("Unexpected data after the last private record.");
      const length = Math.min(record.byteLength - offset, chunk.byteLength - cursor);
      record.set(chunk.subarray(cursor, cursor + length), offset);
      cursor += length;
      offset += length;
      if (offset === record.byteLength) {
        yield record;
        ({ value: size, done } = planned.next());
        record = done ? null : new Uint8Array(size);
        offset = 0;
      }
    }
  }
  if (record?.byteLength === 0) yield record;
  else if (record) throw new Error("Private stream ended before the last record.");
}

function* streamRecordSizes(bytes, extra) {
  const count = recordCount(bytes);
  for (let index = 0; index < count; index++) {
    yield Math.min(maxPrivateRecordBytes, bytes - index * maxPrivateRecordBytes) + extra;
  }
}

function streamAssociatedData(context, bytes) {
  const data = new Uint8Array(context.byteLength + 16);
  data.set(context);
  const view = new DataView(data.buffer, context.byteLength);
  view.setBigUint64(0, BigInt(bytes));
  return (index) => {
    view.setBigUint64(8, BigInt(index));
    return data;
  };
}

// Context must uniquely identify the stream, including its transfer and file.
export async function* sealPrivateStream(key, context, bytes, plaintext) {
  const associatedData = streamAssociatedData(context, bytes);
  let index = 0;
  for await (const record of readRecords(plaintext, streamRecordSizes(bytes, 0))) {
    yield sealPrivateRecord(key, associatedData(index++), record);
  }
}

// Commit a download only after the iterator finishes successfully.
export async function* openPrivateStream(key, context, bytes, ciphertext) {
  const associatedData = streamAssociatedData(context, bytes);
  let index = 0;
  for await (const record of readRecords(ciphertext, streamRecordSizes(bytes, overhead))) {
    yield openPrivateRecord(key, associatedData(index++), record);
  }
}
