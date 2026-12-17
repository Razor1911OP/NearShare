import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const working = await mkdtemp(join(tmpdir(), "nearshare-devices-"));
const captures = process.argv[2] ?? join(working, "screenshots");
await mkdir(captures, { recursive: true });
const profile = join(working, "profile");
const packaged = process.env.NEARSHARE_EXE;
const desktop = resolve("packages/desktop");
const electron = packaged || createRequire(join(desktop, "package.json"))("electron");
const reservation = createServer().listen(0, "127.0.0.1");
await once(reservation, "listening");
const address = reservation.address().port;
await new Promise((done) => reservation.close(done));
const app = spawn(electron, [
  ...(packaged ? [] : [desktop]), "--hidden", "--remote-debugging-port=0", "--user-data-dir=" + profile,
], {
  windowsHide: true, stdio: "ignore",
  env: {
    ...process.env, HOST: "127.0.0.1", NEARSHARE_PORT: String(address), NODE_ENV: "test",
    NEARSHARE_OFFSCREEN_CAPTURE: process.env.NEARSHARE_SKIP_SCREENSHOTS ? "0" : "1",
    NEARSHARE_DEV_ALLOW_SELF_PAIR: "1", DEVICE_HOST: "192.168.50.20", DEVICE_NAME: "Demo host",
    NEARSHARE_INBOX: join(working, "inbox"), LOG_LEVEL: "error",
  },
});

async function until(check, label, time = 15000) {
  const expiry = Date.now() + time;
  let failure;
  while (Date.now() < expiry) {
    try { const result = await check(); if (result) return result; }
    catch (error) { failure = error; }
    await delay(100);
  }
  throw Error("Timed out waiting for " + label, { cause: failure });
}
const head = (token) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });
const selector = (label) => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}&&b.getClientRects().length)`;
let ws;
let peer;
try {
  const target = await until(async () => {
    const port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0];
    const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    return tabs.find((tab) => tab.type === "page" && tab.url.startsWith("http://127.0.0.1:"));
  }, "Electron window");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, "open");
  const messages = new Map();
  const scriptErrors = [];
  let counter = 0;
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") scriptErrors.push(message.params.exceptionDetails.text);
    messages.get(message.id)?.(message);
    messages.delete(message.id);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter;
    const deadline = setTimeout(() => { messages.delete(id); reject(Error("DevTools timeout: " + method)); }, 10000);
    messages.set(id, ({ error, result }) => {
      clearTimeout(deadline);
      if (error) reject(Error(error.message)); else resolve(result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const js = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const visible = (expression) => js(`(()=>{const el=${expression};if(!el||!el.getClientRects().length)return false;
    const rect=el.getBoundingClientRect(),nav=document.querySelector('nav.workspace-nav');
    const navY=nav?.getBoundingClientRect().top;const edge=navY>innerHeight/2?navY:innerHeight;
    return rect.top>=0&&rect.bottom<=edge+1&&rect.left>=-1&&rect.right<=innerWidth+1})()`);
  const viewport = (width, height) => call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const click = async (label) => {
    await until(() => js("Boolean(" + selector(label) + ")"), label);
    await js(selector(label) + ".click()");
  };
  const show = (label) => until(() => js("document.body?.innerText.includes(" + JSON.stringify(label) + ")"), label);
  const setAppearance = async (style, theme) => {
    await js('document.querySelector("[aria-label=\\"Appearance settings\\"]").click()');
    await until(() => js('Boolean(document.querySelector("dialog[open] .theme-choices"))'), "appearance controls");
    await js(`Array.from(document.querySelectorAll("dialog[open] .theme-choices label")).find(l=>l.textContent.trim()==="${theme}").querySelector("input").click()`);
    await js(`document.querySelector("dialog[open] [data-option=${style}] input").click()`);
    await until(() => js(`document.documentElement.dataset.style==="${style}"&&document.documentElement.classList.contains("dark")===${theme === "dark"}`), "appearance applied");
    await js('document.querySelector("dialog[open]").close()');
  };
  async function capture(state) {
    if (packaged || process.env.NEARSHARE_SKIP_SCREENSHOTS) return;
    for (const [name, width] of [["compact", 360], ["desktop", 1280]]) {
      await viewport(width, 800);
      for (const style of ["material", "glass"]) {
        for (const theme of ["light", "dark"]) {
          await setAppearance(style, theme);
          await delay(120);
          assert.ok(await js("document.documentElement.scrollWidth<=innerWidth+1"));
          const { data } = await call("Page.captureScreenshot", { format: "webp", quality: 85 });
          await writeFile(join(captures, `${state}-${name}-${style}-${theme}.webp`), Buffer.from(data, "base64"));
        }
      }
    }
  }
  await call("Runtime.enable");
  await call("Page.enable");
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await show("Start hosting");
  const opening = await js("location.origin + location.pathname");
  await viewport(360, 640);
  assert.ok(await visible(selector("Start hosting")), "Start hosting fits in the compact viewport");
  assert.ok(await visible('document.querySelector("input[inputmode=numeric]")'), "Join input fits in the compact viewport");
  await capture("stopped");
  await click("Start hosting");
  await show("This device (Host)");
  await until(() => js('Boolean(document.querySelector(".host-qr-preview img"))'), "visible invitation QR");
  assert.equal(await js("location.origin + location.pathname"), opening);
  assert.equal(await js('document.querySelectorAll("input[inputmode=numeric]").length'), 0);
  const auth = await js("window.nearShareDesktop.info()");
  const state = await (await fetch(opening + "api/admin/state", { headers: head(auth.identity.token) })).json();
  assert.ok(state.port > 0);
  const invite = await (await fetch(opening + "api/qr", { headers: head(auth.identity.token) })).json();
  assert.equal(new URL(invite.url).port, String(state.port));
  const manualCode = new URLSearchParams(new URL(invite.url).hash.slice(1)).get("code");
  assert.equal(manualCode, state.code);
  await viewport(360, 640);
  assert.ok(await visible('document.querySelector(".host-qr-preview img")'), "QR fits the compact viewport");
  assert.ok(await visible('document.querySelector(".host-invite-grid p")'), "code fits the compact viewport");
  await capture("running");
  await click("Diagnostics");
  await click("Network details");
  await show("boundAddress");
  await click("Diagnostics");

  if (!packaged) {
    const base = "http://127.0.0.1:" + state.port;
    const pair = (body) => fetch(base + "/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await pair({ code: manualCode, deviceId: state.instance })).status, 403);
    const pending = await pair({ code: manualCode, deviceId: "demo-client", name: "Demo phone", kind: "phone" });
    assert.equal(pending.status, 202);
    const { pending: id } = await pending.json();
    await show("Demo phone wants to join");
    await click("Allow");
    const claim = await (await fetch(base + "/api/pair/claim", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pending: id }),
    })).json();
    assert.ok(claim.token);
    assert.equal((await fetch(base + "/api/admin/state", { headers: head(claim.token) })).status, 403);
    peer = new WebSocket(base.replace("http", "ws") + "/events", ["nearshare.v1", claim.token]);
    await once(peer, "open");
    await until(() => js('document.querySelector(".host-summary-toggle")?.getAttribute("aria-expanded")==="false"'), "collapsed inline controls");
    await viewport(360, 640);
    assert.ok(await visible(selector("Send")), "Send fits the compact viewport");
    assert.ok(await visible('document.querySelector("button[aria-label=\\"Remove Demo phone\\"]")'), "client roster fits the compact viewport");
    await js('document.querySelector(".host-summary-toggle").click()');
    assert.equal(await js('document.querySelector(".host-summary-toggle").getAttribute("aria-expanded")'), "true");
    await js('document.querySelector(".host-summary-toggle").click()');
    await click("QR");
    assert.ok(await js('Boolean(document.querySelector("dialog[open] img[alt=\\"Pairing QR code\\"]"))'));
    await js('document.querySelector("dialog[open]").close()');
    await until(() => js('![...document.querySelectorAll("[data-sonner-toast]")].some(el=>el.hasAttribute("data-visible")&&el.getAttribute("data-visible")==="true")'), "join notifications dismissed");
    await capture("connected");

    const payload = Buffer.from("NearShare Devices transfer verification\n");
    const { createHash } = await import("node:crypto");
    const sha = createHash("sha256").update(payload).digest("hex");
    const send = (path, options) => fetch(base + path, { ...options, method: options.method ?? "POST", headers: { ...head(claim.token), ...options.headers } });
    const meta = await (await send("/api/upload/session/start", {
      body: JSON.stringify({ fileCount: 1, files: [{ name: "phone-demo.txt", relativePath: "phone-demo.txt", size: payload.length }], targetRole: "host" }),
    })).json();
    assert.ok(meta.uploadId);
    await click("Stop hosting");
    await until(() => js('Boolean(document.querySelector("dialog[open][aria-label=\\"Confirm stop hosting\\"]"))'), "confirmation during an incoming transfer");
    await js('document.querySelector("dialog[open] button[aria-label=\\"Keep hosting\\"]").click()');
    const path = "/api/upload/session/" + meta.uploadId;
    assert.equal((await send(path + "/chunk?fileIndex=0&chunkIndex=0", {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: payload,
    })).status, 200);
    assert.equal((await send(path + "/complete", { body: JSON.stringify({ sha256s: [sha] }) })).status, 200);
    await js('document.querySelector("nav a[href=\\"#inbox\\"]").click()');
    await show("phone-demo.txt");
    await js('history.pushState(null,"","#host");dispatchEvent(new PopStateEvent("popstate"))');
    await show("This device (Host)");
    assert.equal(await js("location.hash"), "#devices");

    const outgoing = join(working, "windows-demo.txt");
    await writeFile(outgoing, payload);
    await click("Send");
    await show("Choose files to send");
    const { root } = await call("DOM.getDocument");
    const { nodeId } = await call("DOM.querySelector", { nodeId: root.nodeId, selector: '.send-view input[type=file]:not([accept]):not([webkitdirectory])' });
    assert.ok(nodeId);
    await call("DOM.setFileInputFiles", { files: [outgoing], nodeId });
    await until(() => js("Boolean(" + selector("Send 1 file") + ")"), "outgoing file staged");
    await js('document.querySelector(".recipient-trigger").click()');
    await until(() => js('Boolean(document.querySelector("dialog[open] .accent-option"))'), "recipient choices");
    await js('Array.from(document.querySelectorAll("dialog[open] .accent-option")).find(b=>b.textContent.trim()==="Demo phone").click()');
    await until(() => js(selector("Send 1 file") + "?.disabled===false"), "host transport ready");
    await click("Send 1 file");
    const received = await until(async () => {
      const response = await fetch(base + "/api/history", { headers: head(claim.token) });
      const { uploads } = await response.json();
      return uploads.find((upload) => upload.files.some((file) => file.relativePath === "windows-demo.txt"));
    }, "outgoing transfer in recipient history");
    assert.equal(received.files[0].sha256, sha);
    const grant = await (await send("/api/download-ticket", { body: JSON.stringify({ uploadId: received.uploadId, relativePath: "windows-demo.txt" }) })).json();
    assert.ok(grant.path);
    const download = await fetch(new URL(grant.path, base));
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), payload);
    await js('document.querySelector("nav a[href=\\"#devices\\"]").click()');
    const revoked = once(peer, "close");
    await js('document.querySelector("button[aria-label=\\"Remove Demo phone\\"]").click()');
    assert.equal((await revoked)[0].code, 1008);

    await click("Join another host instead");
    await until(() => js('Boolean(document.querySelector("dialog[open][aria-label=\\"Confirm stop hosting\\"]"))'), "stop confirmation");
    await js('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.textContent.trim()==="Stop hosting").click()');
  } else {
    await click("Stop hosting");
  }
  await show("Start hosting");
  assert.equal(await js("location.origin + location.pathname"), opening);
  assert.equal(await js('document.querySelectorAll("input[inputmode=numeric]").length'), 6);
  assert.deepEqual(scriptErrors, []);
  console.log(packaged ? "PASS: packaged Electron starts and stops on Devices"
    : "PASS: Devices, approval, revocation, roster, both transfer directions and old navigation"
      + (process.env.NEARSHARE_SKIP_SCREENSHOTS ? "" : ", with 24 screenshots"));
} finally {
  peer?.close();
  ws?.close();
  if (app.exitCode === null) {
    const exited = once(app, "exit");
    app.kill();
    await Promise.race([exited, delay(3000)]);
  }
}
