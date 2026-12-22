import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const modulePath = process.env.NEARSHARE_CONFORMANCE_ADAPTER;
export const referenceEngine = !modulePath;
export const referenceOnly = {
  skip: referenceEngine ? false : "Inspects Fastify-specific files covered by the reference tests.",
};
const candidate = modulePath ? await import(pathToFileURL(resolve(modulePath)).href) : null;

export async function startFixtureHost({ inbox, port, env }) {
  if (candidate) {
    const running = await candidate.start({ inbox, port, env: { ...env } });
    try {
      assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(running.base).hostname));
      assert.equal(typeof running.admin, "string");
      assert.equal(typeof running.stop, "function");
      return running;
    } catch (issue) {
      await running.stop?.();
      throw issue;
    }
  }
  const info = join(inbox, `admin-link-${randomUUID()}.txt`);
  const child = spawn(process.execPath, ["--no-strip-types", "packages/host/server.js"], {
    env: {
      ...process.env, PORT: String(port), HOST: "0.0.0.0", NEARSHARE_INBOX: inbox,
      NEARSHARE_ADMIN_LINK_FILE: info, LOG_LEVEL: "warn", ...env,
    },
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, "exit");
    child.kill();
    await done;
  };
  try {
    let dashboard;
    for (let i = 0; i < 100 && !dashboard; i++) {
      try { dashboard = new URL(await readFile(info, "utf8")); }
      catch { await delay(50); }
      if (child.exitCode !== null) throw new Error("Host exited during startup");
    }
    assert.ok(dashboard, "Host did not write its ready link.");
    const admin = new URLSearchParams(dashboard.hash.slice(1)).get("admin");
    return { base: dashboard.origin.replace("localhost", "127.0.0.1"), admin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function fixture(env, run) {
  const temp = await realpath(tmpdir());
  const inbox = await mkdtemp(join(temp, "nearshare-role-test-"));
  const blocker = createServer().listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const { port } = blocker.address();
  await new Promise((done) => blocker.close(done));
  let running;
  const start = async () => {
    running = await startFixtureHost({ inbox, port, env });
    const { base, admin } = running;
    const request = (route, { token, body, method, origin = base, browserOrigin } = {}) => fetch(origin + route, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(browserOrigin ? { Origin: browserOrigin } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const state = async () => (await request("/api/admin/state", { token: admin })).json();
    return { base, admin, inbox, request, state, restart: async () => { await running.stop(); return start(); } };
  };
  try { await run(await start()); }
  finally {
    await running?.stop();
    const actual = await realpath(inbox);
    if (dirname(actual) === temp && basename(actual).startsWith("nearshare-role-test-")) await rm(actual, { recursive: true });
  }
}
