import { client, ready } from "@serenity-kit/opaque";

// OPAQUE binds these identifiers into both sides of the exchange.
export function privatePairingIdentifiers(invitationId) {
  return { client: "NearShare client v1", server: `NearShare host invitation v1 ${invitationId}` };
}

export async function startPrivatePairing(password) {
  if (!/^\d{6}$/.test(password)) throw new TypeError("Enter a six-digit pairing code.");
  await ready;
  const { clientLoginState, startLoginRequest } = client.startLogin({ password });
  let finished = false;
  return {
    startLoginRequest,
    finish(invitationId, loginResponse) {
      if (finished) throw new Error("Pairing exchange already finished.");
      finished = true;
      const result = client.finishLogin({
        clientLoginState, loginResponse, password,
        identifiers: privatePairingIdentifiers(invitationId),
      });
      if (!result) return null;
      return { finishLoginRequest: result.finishLoginRequest, sessionKey: result.sessionKey };
    },
  };
}
