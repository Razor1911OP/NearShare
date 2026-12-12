import { openPrivateRecord, privateRecordKey, sealPrivateRecord } from "./private-record.mjs";
import { protectHttpRequest } from "./private-http.mjs";

export const privateSocketProtocol = "nearshare.private.v1";
const text = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function privateSocketProof(sessionKey, url) {
  const { pathname, search } = new URL(url);
  return protectHttpRequest(sessionKey, { method: "GET", target: pathname + search, bodyType: "" }).proof;
}

export function createPrivateSocketCodec(sessionKey, proof, isHost) {
  const hostKey = privateRecordKey(sessionKey, "host WebSocket messages");
  const clientKey = privateRecordKey(sessionKey, "client WebSocket messages");
  const sendKey = isHost ? hostKey : clientKey;
  const receiveKey = isHost ? clientKey : hostKey;
  let sent = 0;
  let received = 0;
  return {
    encode(message) {
      const record = sealPrivateRecord(sendKey, text.encode(`${proof}/${sent}`), text.encode(JSON.stringify(message)));
      sent++;
      return record;
    },
    decode(record) {
      const opened = openPrivateRecord(receiveKey, text.encode(`${proof}/${received}`), record);
      const message = JSON.parse(utf8.decode(opened));
      received++;
      return message;
    },
  };
}
