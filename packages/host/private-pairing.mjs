import { randomUUID } from "node:crypto";
import { client, ready, server } from "@serenity-kit/opaque";
import { privatePairingIdentifiers } from "@nearshare/shared/private-pairing";

export async function createPrivatePairing() {
  await ready;
  const serverSetup = server.createSetup();
  return {
    createInvitation(password) {
      const invitationId = randomUUID();
      const identifiers = privatePairingIdentifiers(invitationId);
      const userIdentifier = `nearshare-invitation-v1:${invitationId}`;
      // The host enrolls its own generated code locally.
      const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
      const { registrationResponse } = server.createRegistrationResponse({
        serverSetup, userIdentifier, registrationRequest,
      });
      const { registrationRecord } = client.finishRegistration({
        password, clientRegistrationState, registrationResponse, identifiers,
      });
      return {
        invitationId,
        challenge(startLoginRequest) {
          const { loginResponse, serverLoginState } = server.startLogin({
            serverSetup, registrationRecord, userIdentifier, identifiers, startLoginRequest,
          });
          let finished = false;
          return {
            loginResponse,
            finish(finishLoginRequest) {
              if (finished) throw new Error("Pairing challenge already finished.");
              finished = true;
              return server.finishLogin({ serverLoginState, identifiers, finishLoginRequest }).sessionKey;
            },
          };
        },
      };
    },
  };
}
