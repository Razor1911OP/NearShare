import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { startPrivatePairing } from "../packages/shared/private-pairing.mjs";

test("the Android OPAQUE asset pairs with the existing client using fresh native entropy", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nearshare-android-opaque-"));
  try {
    const file = join(directory, "host.nearsharejs");
    execFileSync(process.execPath, ["packages/mobile/build-host-opaque.mjs", file]);
    const named = new Map();
    // Provide only Jetpack's named-data API, with no browser TextEncoder, crypto or atob.
    const sandbox = createContext({
      android: {
        async consumeNamedDataAsArrayBuffer(name) {
          if (!named.has(name)) throw new Error("Unknown or consumed Android data");
          const buffer = named.get(name);
          named.delete(name);
          return buffer;
        },
      },
    });
    runInContext(await readFile(file, "utf8"), sandbox);
    function request(op, value) {
      const entropy = randomUUID();
      named.set(entropy, Uint8Array.from(randomBytes(4096)).buffer);
      const args = JSON.stringify({ op, value, id: randomUUID(), entropy });
      return runInContext(`globalThis.nearshareOpaque(${args})`, sandbox);
    }
    const code = "420519";
    const invitation = await request("invite", code);
    const joining = await startPrivatePairing(code);
    const response = await request("start", joining.startLoginRequest);
    const grant = joining.finish(invitation, response);
    assert.equal(await request("finish", grant.finishLoginRequest), grant.sessionKey);
    assert.equal(named.size, 0);
    await assert.rejects(request("finish", grant.finishLoginRequest));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
