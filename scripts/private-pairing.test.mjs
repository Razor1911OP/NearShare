import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createPrivatePairing } from "../packages/host/private-pairing.mjs";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";
import {
  maxPrivateRecordBytes, openPrivateRecord, openPrivateStream, privateRecordKey,
  sealPrivateRecord, sealPrivateStream,
} from "../packages/shared/private-record.mjs";

test("the code authenticates both peers and yields a key for encrypted chunks", async () => {
  const host = await createPrivatePairing();
  const invitation = host.createInvitation("052481");
  const joiner = await startPrivatePairing("052481");
  const challenge = invitation.challenge(joiner.startLoginRequest);
  const finished = joiner.finish(invitation.invitationId, challenge.loginResponse);
  assert.ok(finished);
  const hostKey = challenge.finish(finished.finishLoginRequest);
  assert.equal(hostKey, finished.sessionKey);
  assert.throws(() => challenge.finish(finished.finishLoginRequest), /already finished/);
  const uploadKey = privateRecordKey(finished.sessionKey, "client to host");
  const receiveKey = privateRecordKey(hostKey, "client to host");
  const reverseKey = privateRecordKey(hostKey, "host to client");
  const payload = new Uint8Array(randomBytes(maxPrivateRecordBytes));
  const context = new TextEncoder().encode("upload:123/file:0/chunk:4");
  const alternateContext = new TextEncoder().encode("upload:123/file:0/chunk:5");
  const sealed = sealPrivateRecord(uploadKey, context, payload);
  assert.deepEqual(openPrivateRecord(receiveKey, context, sealed), payload);
  assert.throws(() => openPrivateRecord(receiveKey, alternateContext, sealed));
  assert.throws(() => openPrivateRecord(reverseKey, context, sealed));
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => openPrivateRecord(receiveKey, context, sealed));
  assert.throws(() => openPrivateRecord(receiveKey, context, sealed.subarray(0, 39)), /length/);
});

test("wrong codes, a substituted invitation and unrelated challenges cannot complete pairing", async () => {
  const host = await createPrivatePairing();
  const invitation = host.createInvitation("012345");
  const wrong = await startPrivatePairing("012346");
  const wrongChallenge = invitation.challenge(wrong.startLoginRequest);
  assert.equal(wrong.finish(invitation.invitationId, wrongChallenge.loginResponse), null);

  const substituted = await startPrivatePairing("012345");
  const substitutedChallenge = invitation.challenge(substituted.startLoginRequest);
  assert.equal(substituted.finish("another invitation", substitutedChallenge.loginResponse), null);

  const valid = await startPrivatePairing("012345");
  const firstChallenge = invitation.challenge(valid.startLoginRequest);
  const secondChallenge = invitation.challenge(valid.startLoginRequest);
  const validResult = valid.finish(invitation.invitationId, firstChallenge.loginResponse);
  assert.ok(validResult);
  assert.throws(() => secondChallenge.finish(validResult.finishLoginRequest));
  assert.equal(firstChallenge.finish(validResult.finishLoginRequest), validResult.sessionKey);
});

async function collected(records) {
  const parts = [];
  for await (const record of records) parts.push(Buffer.from(record));
  return parts;
}

test("stream framing authenticates ordered records and rejects truncation, replay and appended bytes", async () => {
  const key = randomBytes(32);
  const context = new TextEncoder().encode("private download / transfer 1 / file 0 / request 2");
  const input = randomBytes(2 * maxPrivateRecordBytes + 59);
  const sealed = await collected(sealPrivateStream(key, context, input.byteLength, [
    input.subarray(0, 49), input.subarray(49),
  ]));
  assert.equal(sealed.length, 3);
  const last = sealed[2];
  const decoded = await collected(openPrivateStream(key, context, input.byteLength, [
    sealed[0].subarray(0, 5), Buffer.concat([sealed[0].subarray(5), sealed[1], last]),
  ]));
  assert.deepEqual(Buffer.concat(decoded), input);
  await assert.rejects(collected(openPrivateStream(key, context, input.byteLength, [
    sealed[0], sealed[1], last.subarray(0, -1),
  ])), /ended before/);
  await assert.rejects(collected(openPrivateStream(key, context, input.byteLength, [
    sealed[0], sealed[0], last,
  ])));
  await assert.rejects(collected(openPrivateStream(key, context, input.byteLength, [
    ...sealed, new Uint8Array(1),
  ])), /after the last/);
  const empty = await collected(sealPrivateStream(key, context, 0, []));
  assert.equal(empty.length, 1);
  assert.equal(empty[0].byteLength, 40);
  assert.deepEqual(await collected(openPrivateStream(key, context, 0, empty)), [Buffer.alloc(0)]);
  await assert.rejects(collected(openPrivateStream(key, context, 0, [])), /ended before/);
});
