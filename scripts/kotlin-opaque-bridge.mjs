import { createInterface } from "node:readline";
import { createPrivatePairing } from "../packages/host/private-pairing.mjs";

// JVM fixture only. The existing OPAQUE library owns all registration and login state.
const provider = await createPrivatePairing();
let invitation;
let login;
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  try {
    const { op, value } = JSON.parse(line);
    let output;
    if (op === "invite") {
      invitation = provider.createInvitation(value);
      login = undefined;
      output = { invitationId: invitation.invitationId };
    } else if (op === "start") {
      login = invitation.challenge(value);
      output = { loginResponse: login.loginResponse };
    } else if (op === "finish") {
      const current = login;
      login = undefined;
      output = { key: current.finish(value) };
    } else throw Error("Invalid operation");
    process.stdout.write(JSON.stringify(output) + "\n");
  } catch {
    process.stdout.write('{"error":"OPAQUE operation failed."}\n');
  }
}
