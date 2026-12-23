import assert from "node:assert/strict";

process.env.NEARSHARE_CONFORMANCE_ADAPTER = "scripts/kotlin-host-adapter.mjs";
const { fixture } = await import("./host-conformance-fixture.mjs");

await fixture({ NODE_ENV: "test", NEARSHARE_DEV_ALLOW_SELF_PAIR: "1" }, async ({ base, admin, request, state }) => {
  const health = await (await request("/api/health")).json();
  assert.equal(String(health.port), new URL(base).port);
  assert.equal((await request("/api/admin/state")).status, 403);
  const initial = await state();
  assert.equal(initial.approval, true);
  assert.equal((await request("/api/pair", { body: { code: initial.code, deviceId: initial.instance } })).status, 403);
  const body = { code: initial.code, deviceId: "phone", name: "Fixture phone" };
  const joining = await request("/api/pair", { body });
  assert.equal(joining.status, 202);
  const { pending } = await joining.json();
  assert.equal((await request("/api/pair", { body })).status, 401);
  assert.equal((await request(`/api/admin/pending/${pending}`, { token: admin, body: { allow: true } })).status, 200);
  const { token, role, scopes } = await (await request("/api/pair/claim", { body: { pending } })).json();
  assert.equal(role, "client");
  assert.deepEqual(scopes, ["send", "receive", "notes", "clipboard"]);
  assert.equal((await request("/api/admin/state", { token })).status, 403);
  assert.equal((await request("/api/client/session", { token })).status, 200);
  assert.equal((await request("/api/admin/devices/phone", { token: admin, method: "DELETE" })).status, 200);
  assert.equal((await request("/api/client/session", { token })).status, 401);
});
console.log("PASS: loopback-only Kotlin health, single-use code, approval, client scope declaration and revocation");
