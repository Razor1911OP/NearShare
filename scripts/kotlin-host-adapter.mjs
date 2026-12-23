import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function start({ inbox, port, env }) {
  const library = resolve("packages/mobile/experimental-host/build/install/nearshare-experimental-host/lib");
  await access(library);
  const java = process.env.JAVA_HOME
    ? join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java") : "java";
  const ready = join(inbox, `kotlin-ready-${randomUUID()}.txt`);
  const child = spawn(java, ["-cp", join(library, "*"), "com.nearshare.host.MainKt"], {
    env: { ...process.env, ...env, NEARSHARE_EXPERIMENTAL_PORT: String(port), NEARSHARE_EXPERIMENTAL_READY: ready,
      NEARSHARE_KOTLIN_OPAQUE_NODE: process.execPath, NEARSHARE_KOTLIN_OPAQUE_SCRIPT: resolve("scripts/kotlin-opaque-bridge.mjs") },
    stdio: ["ignore", "ignore", "ignore"],
    windowsHide: true,
  });
  let launchFailure;
  child.on("error", (error) => { launchFailure = error; });
  const stop = async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "exit");
    child.kill();
    await closed;
  };
  try {
    for (let i = 0; i < 120; i++) {
      if (launchFailure) throw launchFailure;
      if (child.exitCode !== null) throw Error("The Kotlin fixture stopped during startup.");
      const data = await readFile(ready, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      });
      if (data) {
        const url = new URL(data);
        return { base: url.origin, admin: new URLSearchParams(url.hash.slice(1)).get("admin"), stop };
      }
      await delay(50);
    }
    throw Error("The Kotlin fixture did not become ready.");
  } catch (error) {
    await stop();
    throw error;
  }
}
