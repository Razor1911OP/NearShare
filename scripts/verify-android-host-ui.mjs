import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const device = process.argv[2] || "";
const gated = process.argv.includes("--gated");
assert.match(device, /^emulator-\d+$/, "Use an isolated Android emulator.");
const pkg = "com.nearshare.mobile";
const binary = process.env.NEARSHARE_ADB || (process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools", "adb") : "adb");
const adb = (...args) => execFileSync(binary, ["-s", device, ...args], { windowsHide: true, encoding: "utf8", timeout: 15_000 }).trim();
async function until(action, name) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const result = await action().catch(() => false);
    if (result) return result;
    await delay(200);
  }
  throw Error("Timed out waiting for " + name);
}

adb("shell", "am", "start", "-W", "-n", pkg + "/.MainActivity");
const pid = adb("shell", "pidof", pkg);
const port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid);
let socket;
try {
  const page = await until(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return pages.find((item) => item.type === "page" && item.url.startsWith("http://localhost/"));
  }, "the Android WebView");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open");
  const pending = new Map();
  let next = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    const callback = pending.get(message.id);
    if (!callback) return;
    pending.delete(message.id);
    callback(message);
  });
  const evaluate = (expression) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(Error("Android WebView did not respond.")); }, 8000);
    pending.set(id, (response) => {
      clearTimeout(timeout);
      if (response.error || response.result?.exceptionDetails) reject(Error(response.error?.message || response.result.exceptionDetails.text));
      else resolve(response.result?.result?.value);
    });
    socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
  });
  await until(() => evaluate('/Join a session|Pair device/.test(document.body.innerText)'), "Join");
  const host = `Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Start hosting")`;
  if (gated) {
    assert.equal(await evaluate(`Boolean(${host})`), false);
    const enabled = await evaluate('window.Capacitor.Plugins.NearShareHost.info().then(state => state.available)');
    assert.equal(enabled, false);
    console.log("PASS: the normal Android APK hides Host and keeps its native start gate closed.");
  } else {
    await until(() => evaluate(`Boolean(${host})`), "the Android Start hosting button");
    await evaluate(`${host}.click()`);
    await until(() => evaluate(`Boolean(document.querySelector('img[alt="Pairing QR code"]')) && /Running/.test(document.body.innerText)`), "Android hosting status and QR");
    assert.ok(await evaluate('/http:\\/\\/(10\\.|192\\.168\\.|172\\.)/.test(document.body.innerText)'));
    await evaluate('Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Stop hosting" && button.getClientRects().length).click(); true');
    await until(() => evaluate(`Boolean(${host})`), "return to Android Join");
    console.log("PASS: Android Devices started the native foreground host, loaded admin state and QR, and stopped from the same page.");
  }
} finally {
  socket?.close();
  adb("forward", "--remove", "tcp:" + port);
}
