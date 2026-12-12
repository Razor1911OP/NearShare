import { startPrivatePairing } from "./private-pairing.mjs";
import { makeClaimProof, openPairingReply } from "./private-record.mjs";

export async function startPrivateJoin(post, code, device) {
  const client = await startPrivatePairing(code);
  const challenge = await post("/api/pair/private/start", { ...device, startLoginRequest: client.startLoginRequest });
  const established = client.finish(challenge.invitationId, challenge.loginResponse);
  if (!established) throw new Error("The pairing code is invalid, expired, or already used.");
  const { sessionKey, finishLoginRequest } = established;
  const reply = await post("/api/pair/private/finish", { challengeId: challenge.challengeId, finishLoginRequest });
  return {
    sessionKey,
    result: openPairingReply(sessionKey, challenge.challengeId, reply.protected),
    async claim(pending) {
      const approved = await post("/api/pair/claim", { pending, proof: makeClaimProof(sessionKey, pending) });
      return openPairingReply(sessionKey, pending, approved.protected);
    },
  };
}
