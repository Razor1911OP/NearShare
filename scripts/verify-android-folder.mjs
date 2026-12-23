import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { on, once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const device = process.argv[2] || "";
assert.match(device, /^emulator-\d+$/, "Select an isolated Android emulator.");
const folder = process.argv[3] || "NearSharePreview6";
assert.match(folder, /^[a-zA-Z0-9_]{3,50}$/);
const packageName = "com.nearshare.mobile";
const adbPath = process.env.NEARSHARE_ADB || (process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools", "adb") : "adb");
const adb = (...args) => execFileSync(adbPath, ["-s", device, ...args], {
  windowsHide: true, timeout: 15_000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
}).trim();

async function until(check, label, timeout = 12_000) {
  const end = Date.now() + timeout;
  let failure;
  do {
    try { const result = await check(); if (result) return result; }
    catch (error) { failure = error; }
    await delay(250);
  } while (Date.now() < end);
  throw Error("Timed out: " + label, { cause: failure });
}

async function launch() {
  adb("shell", "am", "start", "-W", "-n", packageName + "/.MainActivity");
  const pid = adb("shell", "pidof", packageName);
  const port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid);
  const page = await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find(({ type, url }) => type === "page" && new URL(url).hostname === "localhost");
  }, "NearShare WebView");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open");
  let id = 0;
  return {
    async evaluate(expression) {
      const command = ++id;
      const respond = on(socket, "message", { signal: AbortSignal.timeout(15_000) });
      socket.send(JSON.stringify({ id: command, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
      for await (const [event] of respond) {
        const message = JSON.parse(event.data);
        if (message.id !== command) continue;
        if (message.error || message.result.exceptionDetails) throw Error(message.result?.exceptionDetails?.exception?.description ?? message.error?.message ?? "Storage evaluation failed");
        return message.result.result.value;
      }
      throw Error("WebView disconnected");
    },
    close() {
      socket.close();
      adb("forward", "--remove", "tcp:" + port);
    },
  };
}

const tree = `/sdcard/Documents/${folder}`;
const dump = "/data/local/tmp/nearshare-picker-" + randomBytes(6).toString("hex") + ".xml";
function controls() {
  adb("shell", "uiautomator", "dump", dump);
  const xml = adb("shell", "cat", dump);
  return [...xml.matchAll(/<node ([^>]+)>/g)].map(([, node]) => {
    const get = (key) => node.match(new RegExp(key + '="([^"]*)"'))?.[1] || "";
    return { label: get("text") || get("content-desc"), bounds: get("bounds").match(/\d+/g)?.map(Number) };
  }).filter(({ label, bounds }) => label && bounds?.length === 4);
}
async function tap(pattern) {
  const { bounds: [x, y, right, bottom] } = await until(() => controls().find(({ label }) => pattern.test(label)), String(pattern));
  adb("shell", "input", "tap", String(Math.round((x + right) / 2)), String(Math.round((y + bottom) / 2)));
}

let web;
try {
  adb("shell", "mkdir", "-p", tree);
  web = await launch();
  await until(() => web.evaluate('window.Capacitor?.isPluginAvailable("NearShareInboxStorage")'), "Android storage bridge");
  await web.evaluate('window.folderSelection = window.Capacitor.Plugins.NearShareInboxStorage.configure({operation:"change"}); true');
  try {
    const initial = await until(() => {
      const visible = controls();
      return visible.some(({ label }) => /show roots|use this folder/i.test(label) || label === folder) ? visible : null;
    }, "Android system folder picker");
    if (!initial.some(({ label }) => label === folder)) {
      if (!initial.some(({ label }) => /^documents$/i.test(label))) {
        await tap(/show roots|files on/i);
        await tap(/sdk[_ ]|internal storage|pixel/i);
      }
      await tap(/^documents$/i);
    }
    await tap(new RegExp("^" + folder + "$"));
    await tap(/^use this folder$/i);
    await tap(/^allow$/i);
  } catch (error) {
    console.log("Visible picker controls:", controls().map(({ label }) => label));
    throw error;
  }
  assert.equal((await web.evaluate("window.folderSelection")).path, folder);
  web.close();
  web = undefined;
  adb("shell", "am", "force-stop", packageName);
  web = await launch();
  await until(() => web.evaluate('window.Capacitor?.isPluginAvailable("NearShareInboxStorage")'), "restored Android storage bridge");
  const status = await web.evaluate('window.Capacitor.Plugins.NearShareInboxStorage.configure({operation:"status"})');
  assert.equal(status.path, folder);
  assert.ok(!status.warnings.some((line) => /reconnect/i.test(line)));
  console.log(`PASS: Android system picker saved ${tree} and restored write access after relaunch.`);
} finally {
  web?.close();
}
