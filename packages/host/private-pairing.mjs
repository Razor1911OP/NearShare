import { randomUUID } from "node:crypto";
import { createPrivatePairingProvider } from "@nearshare/shared/private-pairing-server";

export function createPrivatePairing() {
  return createPrivatePairingProvider(randomUUID);
}
