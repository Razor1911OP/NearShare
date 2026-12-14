import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

if (process.platform !== "win32" || !process.argv[2]) {
  throw new Error("Supply the path to an unpacked NearShare.exe on Windows.");
}
const executable = resolve(process.argv[2]);
const profile = await mkdtemp(join(tmpdir(), "nearshare-windows-vault-"));
const portFile = join(profile, "DevToolsActivePort");
const vault = join(profile, "client-session.bin");
const legacyDeviceId = "nearshare-vault-test-device";
const marker = JSON.stringify({
  id: legacyDeviceId,
  token: "a".repeat(43),
  base: "http://127.0.0.1:1",
  name: "Vault test device",
  expiresAt: Date.now() + 300_000,
});

async function run(check) {
  const previous = await readFile(portFile, "utf8").catch(() => "");
  const app = spawn(executable, ["--join", "--hidden", `--user-data-dir=${profile}`, "--remote-debugging-port=0"], {
    windowsHide: true,
    stdio: "ignore",
  });
  const exited = once(app, "exit");
  let socket;
  try {
    let target;
    for (let i = 0; i < 120 && !target; i++) {
      if (app.exitCode !== null) throw new Error("NearShare did not start.");
      try {
        const current = await readFile(portFile, "utf8");
        if (current !== previous) {
          const [port] = current.split(/\r?\n/);
          const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
          target = pages.find((page) => page.type === "page" && new URL(page.url).pathname === "/join");
        }
      } catch {}
      if (!target) await delay(100);
    }
    assert.ok(target, "The desktop Join window opened");
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, "open");
    let nextId = 0;
    const evaluate = (expression) => new Promise((resolveResult, rejectResult) => {
      const id = ++nextId;
      const cleanup = () => { clearTimeout(timeout); socket.removeEventListener("message", reply); };
      const timeout = setTimeout(() => { cleanup(); rejectResult(new Error("Desktop vault check timed out.")); }, 20_000);
      function reply({ data }) {
        const response = JSON.parse(data);
        if (response.id !== id) return;
        cleanup();
        const error = response.error?.message ?? response.result?.exceptionDetails?.exception?.description;
        if (error) rejectResult(new Error(error));
        else resolveResult(response.result.result.value);
      }
      socket.addEventListener("message", reply);
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
      ready = await evaluate("Boolean(window.nearShareVault && document.body)");
      if (!ready) await delay(100);
    }
    assert.ok(ready, "The Join window has initialized local credential storage");
    await check(evaluate);
  } finally {
    // Kill the isolated process without letting Electron flush preferences on a normal quit.
    if (app.exitCode === null) app.kill();
    socket?.close();
    await exited;
  }
}

await run(async (evaluate) => {
  await evaluate(`window.nearShareVault.write(${JSON.stringify(marker)})`);
  const written = await readFile(vault);
  assert.ok(written.length > marker.length);
  assert.ok(!written.includes(Buffer.from(legacyDeviceId)), "The marker is encrypted on disk");
  assert.equal(await evaluate("window.nearShareDesktop.deviceId()"), legacyDeviceId, "A previous session's device identity is migrated");
});
await run(async (evaluate) => {
  assert.equal(await evaluate("window.nearShareVault.read()"), marker, "The completed write survives a forced exit");
  await evaluate("window.nearShareVault.write(null)");
  assert.equal(await evaluate("window.nearShareVault.read()"), null, "Forget removes the saved credential");
});
await run(async (evaluate) => {
  assert.equal(await evaluate("window.nearShareVault.read()"), null, "The deleted credential does not reappear");
  assert.equal(await evaluate("window.nearShareDesktop.deviceId()"), legacyDeviceId, "A fresh Join uses the same device identity");
});
console.log("PASS: Windows restored the encrypted credential after forced exit, cleared it on request, and kept the client device ID across fresh Join sessions.");
