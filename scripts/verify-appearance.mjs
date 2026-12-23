import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { verifyJoinAppearance } from "./verify-join-appearance.mjs";
import { verifyTransferGallery } from "./verify-transfer-gallery.mjs";
import { verifyMotion } from "./verify-motion.mjs";

const scratch = await mkdtemp(join(tmpdir(), "nearshare-theme-check-"));
const pics = process.argv[2] ?? join(scratch, "screenshots");
await mkdir(pics, { recursive: true });
const children = [];
async function until(fn, label) {
  let last;
  for (let i = 0; i < 100; i++) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error("Timed out: " + label, { cause: last });
}
async function host(label, ui) {
  const tcp = createServer().listen(0, "127.0.0.1");
  await once(tcp, "listening");
  const port = tcp.address().port;
  await new Promise((done) => tcp.close(done));
  const link = join(scratch, label + "-admin");
  const child = spawn(process.execPath, ["packages/host/server.js"], {
    env: { ...process.env, NODE_ENV:"test", NEARSHARE_DEV_ALLOW_SELF_PAIR:"1", PORT:String(port), HOST:"127.0.0.1",
      NEARSHARE_UI_DIR:resolve(ui), NEARSHARE_INBOX:join(scratch,label), NEARSHARE_ADMIN_LINK_FILE:link, DEVICE_NAME:"Demo host", LOG_LEVEL:"error" },
    stdio:"ignore", windowsHide:true,
  });
  children.push(child);
  const admin = await until(async () => new URL(await readFile(link, "utf8")), "host startup");
  return { base: "http://127.0.0.1:" + admin.port,
    address: admin.href.replace("localhost", "127.0.0.1"),
    token: new URLSearchParams(admin.hash.slice(1)).get("admin") };
}
const profile = join(scratch, "chrome");
const executable = process.env.NEARSHARE_CHROME ?? join(process.env.ProgramFiles ?? "C:/Program Files", "Google/Chrome/Application/chrome.exe");
const chrome = spawn(executable, [
  "--headless=new","--disable-gpu","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank",
], { stdio:"ignore", windowsHide:true });
children.push(chrome);
let socket;
try {
  const after = await host("palette", process.env.NEARSHARE_APPEARANCE_UI || "packages/ui/out");
  const debug = await until(async () => (await readFile(join(profile,"DevToolsActivePort"),"utf8")).split(/\r?\n/)[0], "Chrome debugger");
  const target = (await (await fetch("http://127.0.0.1:"+debug+"/json/list")).json()).find((page) => page.type === "page");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === "Runtime.exceptionThrown") errors.push(reply.params.exceptionDetails.text);
    if (reply.method === "Log.entryAdded" && reply.params.entry.level === "error") errors.push(reply.params.entry.text);
    const callback = pending.get(reply.id);
    if (!callback) return;
    pending.delete(reply.id);
    if (reply.error) callback.reject(Error(reply.error.message)); else callback.resolve(reply.result);
  };
  const cdp = (method, params={}) => new Promise((resolve,reject) => {
    const id = ++sequence; pending.set(id,{resolve,reject});
    socket.send(JSON.stringify({id,method,params}));
  });
  const js = async (expression) => {
    const result = await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const show = (message) => until(() => js("document.body?.innerText.includes(" + JSON.stringify(message) + ")"), message);
  const viewport = async (width,height,mobile=true) => {
    await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
    await cdp("Emulation.setTouchEmulationEnabled",{enabled:mobile,maxTouchPoints:1});
  };
  const navigate = async (url, text) => { await cdp("Page.navigate",{url}); await show(text); await sleep(240); };
  const button = (label) => "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==="+JSON.stringify(label)+"&&b.getClientRects().length)";
  const nav = async (id) => { await js("document.querySelector('nav a[href=\"#" + id + "\"]').click()"); await sleep(110); };
  const check = async (label, primary) => {
    const metrics = await js("({width:innerWidth,scroll:document.documentElement.scrollWidth})");
    assert.ok(metrics.scroll <= metrics.width + 1, label + " overflows: " + JSON.stringify(metrics));
    if (primary) {
      const onScreen = await js("(()=>{const b="+button(primary)+";if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1})()");
      assert.ok(onScreen,label + " primary action off screen");
    }
  };

  await cdp("Runtime.enable");
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  if (process.argv.includes("--motion")) {
    await viewport(1280, 800, false);
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await navigate(after.base + "/join", "Pair device");
    await verifyMotion({ cdp, js, until, pics, baseline: process.argv.includes("--baseline"), socket });
  } else if (process.argv.includes("--gallery")) {
    await viewport(360, 800);
    await navigate(after.base + "/gallery.html", "Transfer and storage states");
    await verifyTransferGallery({ cdp, js, until, viewport, pics });
    assert.deepEqual(errors, []);
  } else if (process.argv.includes("--join")) {
    await viewport(360, 640);
    await navigate(after.base + "/join", "Pair device");
    await verifyJoinAppearance({ cdp, js, until, viewport, pics });
    assert.deepEqual(errors, []);
  } else {
  await viewport(360,640,true);
  const headers={Authorization:"Bearer "+after.token,"Content-Type":"application/json"};
  assert.equal((await fetch(after.base+"/api/admin/settings",{method:"POST",headers,body:JSON.stringify({approval:false})})).status,200);
  const state=await (await fetch(after.base+"/api/admin/state",{headers})).json();
  await navigate(after.base+"/join#code="+state.code,"Pair device");
  await until(()=>js(button("Pair device")+"?.disabled===false"),"invitation filled");
  await js(button("Pair device")+".click()");
  await show("Nearby devices");
  await until(()=>js('![...document.querySelectorAll("[data-sonner-toaster] li")].some(node=> node.textContent.includes("Paired with"))'),"pairing notification dismissed");
  assert.equal(await js('document.querySelectorAll("nav.workspace-nav a").length'),5);
  assert.ok(await js('[...document.querySelectorAll("nav.workspace-nav a")].every(a=>a.offsetHeight>=48&&parseFloat(getComputedStyle(a).fontSize)>=12)'));
  await js('document.querySelector(".ns-connection-toggle").click()');
  assert.equal(await js('document.querySelector(".ns-connection-toggle").getAttribute("aria-expanded")'),"true");
  assert.equal(await js('document.querySelector(".ns-top").innerText.includes("127.0.")'),false);
  await js('document.querySelector(".ns-connection-toggle").click()');
  const visible = (selector) => js(`(() => {
    const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(node=>node.getClientRects().length);
    if(!e)return false;
    const rect=e.getBoundingClientRect();
    const edge=document.querySelector(".workspace-nav").getBoundingClientRect().top;
    return rect.width>0&&rect.top>=0&&rect.bottom<=edge+1;
  })()`);
  const compact = [["devices",".ns-panel-stack [hidden]"],["send",".send-choices"],["inbox","input[aria-label='Search inbox']"],["history","#history-search,input[aria-label='Search history'],input[placeholder^='Search']"],["notes",".ns-panel-stack h2"],["settings",".ns-panel-stack h2"]];
  for(const [id,locator] of compact){
    if(id==="settings") await js('document.querySelector("button[aria-label=Settings]").click()');
    else await nav(id);
    await check(id+" 360x640");
    if(id==="send") {
      assert.ok(await visible(locator),"all file source choices fit");
      assert.ok(await visible(".send-bar"),"Send bar is above nav");
      assert.equal(await js('document.querySelector(".send-submit button").disabled'),true);
      await show("Choose files to send");
    } else if(id!=="devices") assert.ok(await visible(locator),id+" primary content fits");
  }
  for(const size of [768,1280]){
    await viewport(size,800,false);
    await nav("send"); await check("Send "+size);
  }
  await viewport(360,800,true); await nav("send");
  await js('document.querySelector("[aria-label=\\"Appearance settings\\"]").click()');
  await until(()=>js('Boolean(document.querySelector("dialog.appearance-dialog[open]"))'),"appearance open");
  const getColor = `(() => {
    const probe=document.createElement("canvas").getContext("2d");
    function rgba(css){probe.clearRect(0,0,1,1);probe.fillStyle=css;probe.fillRect(0,0,1,1);return [...probe.getImageData(0,0,1,1).data];}
    const root=getComputedStyle(document.documentElement);
    const tile=document.querySelector(".send-tile-icon");
    const main=document.querySelector(".send-tile");
    const a=document.querySelector(".send-submit button");
    return {seed:rgba(root.getPropertyValue("--palette-seed")),icon:rgba(getComputedStyle(tile).color),
      iconFill:rgba(getComputedStyle(tile).backgroundColor),body:rgba(getComputedStyle(main).color),
      fill:rgba(getComputedStyle(main).backgroundColor),primary:rgba(root.getPropertyValue("--primary")),
      onPrimary:rgba(root.getPropertyValue("--primary-foreground")),track:rgba(root.getPropertyValue("--surface-sunken")),
      disabled:rgba(getComputedStyle(a).color),disabledFill:rgba(getComputedStyle(a).backgroundColor)};
  })()`;
  const palettes = ["orange","green","cyan","purple","red","yellow","indigo","teal","rose","slate","lime","copper"];
  const rows = [];
  for(const mode of ["light","dark"]){
    const modeInput=`Array.from(document.querySelectorAll("dialog[open] .theme-choices label")).find(l=>l.textContent.trim()==="${mode}").querySelector("input")`;
    await js(modeInput+".click()");
    for(const style of ["material","glass"]){
      await js('document.querySelector("dialog[open] [data-option='+style+'] input").click()');
      for(const palette of palettes){
        await js('document.querySelector("dialog[open] [data-swatch='+palette+'] input").click()');
        await until(()=>js(`document.documentElement.dataset.accent==="${palette}"&&document.documentElement.dataset.style==="${style}"&&document.documentElement.classList.contains("dark")===${mode==="dark"}`),"palette applied");
        await js('document.querySelector("dialog[open]").close()');
        await sleep(120);
        const name=[mode,style,palette].join("-");
        const png=await cdp("Page.captureScreenshot",{format:"png"});
        await writeFile(join(pics,name+".png"),Buffer.from(png.data,"base64"));
        rows.push({mode,style,palette,...await js(getColor)});
        await js('document.querySelector("[aria-label=\\"Appearance settings\\"]").click()');
        await until(()=>js('Boolean(document.querySelector("dialog[open]"))'),"appearance reopened");
      }
    }
  }
  await writeFile(join(pics,"tokens.json"), JSON.stringify(rows));
  assert.deepEqual(errors,[]);
  console.log("PASS: compact layout, five tabs and 48 palette screenshots in " + pics);
  }
} finally {
  socket?.close();
  for (const child of children) child.kill();
}
