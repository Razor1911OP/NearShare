import { withNativeEntropy } from "./host-opaque-globals.mjs";
import { createPrivatePairingProvider } from "@nearshare/shared/private-pairing-server";

let provider;
let invitation;
let login;
let nextId;

globalThis.nearshareOpaque = async ({ op, value, id, entropy }) => withNativeEntropy(entropy, async () => {
  if (op === "invite") {
    nextId = id;
    provider ??= await createPrivatePairingProvider(() => nextId);
    login = undefined;
    invitation = provider.createInvitation(value);
    return invitation.invitationId;
  }
  if (op === "start") {
    login = undefined;
    login = invitation.challenge(value);
    return login.loginResponse;
  }
  if (op === "finish") {
    const current = login;
    login = undefined;
    return current.finish(value);
  }
  throw new Error("Unknown OPAQUE operation.");
});
