import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const palettes = ["orange", "green", "cyan", "purple", "red", "yellow", "indigo", "teal", "rose", "slate", "lime", "copper"];
const modes = ["light", "dark"];
const styles = ["material", "glass"];
const sizes = [[360, 640], [412, 915], [800, 1280], [915, 412], [1280, 800]];
const targets = {
  heading: [".devices-entry .pair-content h2"],
  label: [".pair-code-form legend"],
  helper: [".pair-code-form p"],
  codePlaceholder: [".pair-code-cell", "::placeholder"],
  pair: [".pair-submit"],
  scan: [".pair-scan"],
  more: [".pair-more summary"],
  advanced: [".pair-advanced summary"],
  history: [".devices-recent button"],
};

const colorLuminance = (rgb) => rgb.slice(0, 3).map((v) => v / 255)
  .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((value, component, i) => value + component * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const x = colorLuminance(a), y = colorLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

export async function verifyJoinAppearance({ cdp, js, until, viewport, pics }) {
  const appearance = async (mode, style, palette) => {
    await js('document.querySelector(\'[aria-label="Appearance settings"]\').click()');
    await until(() => js('Boolean(document.querySelector("dialog[open] .theme-choices"))'), "appearance dialog");
    await js(`[...document.querySelectorAll("dialog[open] .theme-choices label")].find(l=>l.textContent.trim()==="${mode}").querySelector("input").click()`);
    await js(`document.querySelector("dialog[open] [data-option=${style}] input").click()`);
    await js(`document.querySelector("dialog[open] [data-swatch=${palette}] input").click()`);
    await until(() => js(`document.documentElement.dataset.style==="${style}"&&document.documentElement.dataset.accent==="${palette}"&&document.documentElement.classList.contains("dark")===${mode === "dark"}`), "appearance applied");
    await js('document.querySelector("dialog[open]").close();document.activeElement?.blur();window.scrollTo(0,0)');
    await wait(85);
  };

  const layout = () => js(`(() => {
    const card = document.querySelector('section[aria-label="Join"]');
    const box=(selector)=> {
      const {top,bottom,left,right,height,width}=document.querySelector(selector).getBoundingClientRect();
      return {top,bottom,left,right,height,width};
    };
    const codes = [...document.querySelectorAll(".pair-code-cell")].map(node=>node.getBoundingClientRect());
    const bounds = box('section[aria-label="Join"]');
    const frame = box(".devices-entry");
    return { centered: Math.abs(bounds.left + bounds.right - frame.left - frame.right) < 3,
      overflow: document.documentElement.scrollWidth > innerWidth+1,
      equal: codes.every((r,i)=>Math.abs(r.width-codes[0].width)<1&&r.height>=48&&(!i||r.left-codes[i-1].right>=4)),
      gap: box(".pair-submit").top-box(".pair-code-grid").bottom,
      recent: box(".devices-recent").top-card.getBoundingClientRect().bottom,
      scan: box(".pair-scan"), more: box(".pair-more summary") };
  })()`);

  for (const [width, height] of sizes) {
    await viewport(width, height, width !== 1280);
    for (const mode of modes) for (const style of styles) {
      await appearance(mode, style, "cyan");
      const bounds = await layout();
      assert.ok(bounds.centered && !bounds.overflow && bounds.equal && bounds.gap >= 7 && bounds.recent >= 12, JSON.stringify({ width, height, bounds }));
      assert.ok(bounds.scan.right <= bounds.more.left || bounds.scan.bottom <= bounds.more.top, "QR controls overlap");
      if (width === 360) assert.ok(bounds.scan.bottom <= height, "QR action below compact viewport");
      const { data } = await cdp("Page.captureScreenshot", { format: "webp", quality: 85 });
      await writeFile(join(pics, `join-${width}x${height}-${mode}-${style}.webp`), Buffer.from(data, "base64"));
    }
  }

  // Sample the rendered backing surface with the text temporarily hidden so Glass compositing is included.
  const measure = async (selection) => {
    const probes = await js(`(() => {
      const canvas = document.createElement("canvas").getContext("2d",{willReadFrequently:true});
      return Object.entries(${JSON.stringify(selection)}).map(([label,[selector,pseudo]]) => {
        const el=document.querySelector(selector);
        const {left, right, top, bottom}=el.getBoundingClientRect();
        canvas.clearRect(0,0,1,1);
        canvas.fillStyle=getComputedStyle(el,pseudo??null).color;
        canvas.fillRect(0,0,1,1);
        return {label,selector,pseudo,left,right,top,bottom,ink:[...canvas.getImageData(0,0,1,1).data]};
      });
    })()`);
    await js(`(() => {
      const style=document.createElement("style");
      style.id="join-contrast-background";
      style.textContent=${JSON.stringify(probes.map(({selector,pseudo}) => `${selector}${pseudo ?? ""}{-webkit-text-fill-color:transparent!important}`).join("\n"))};
      document.head.append(style);
    })()`);
    let captured;
    try { captured = await cdp("Page.captureScreenshot", { format: "png" }); }
    finally { await js('document.getElementById("join-contrast-background").remove()'); }
    const samples = await js(`(async()=> {
      const decoded=await createImageBitmap(await (await fetch("data:image/png;base64,${captured.data}")).blob());
      const canvas=new OffscreenCanvas(decoded.width,decoded.height).getContext("2d",{willReadFrequently:true});
      canvas.drawImage(decoded,0,0);
      return ${JSON.stringify(probes)}.map(({label,left,right,top,bottom,ink}) => {
        const points=[];
        for (const a of [0.28,0.5,0.72]) for (const b of [0.33,0.66]) {
          points.push([...canvas.getImageData(Math.round(left+(right-left)*a),Math.round(top+(bottom-top)*b),1,1).data]);
        }
        return {label,ink,points};
      });
    })()`);
    return Object.fromEntries(samples.map(({ label, ink, points }) => [label, Math.min(...points.map((pixel) => ratio(ink, pixel)))]));
  };

  const results = [];
  await viewport(360, 640);
  for (const mode of modes) for (const style of styles) for (const palette of palettes) {
    await appearance(mode, style, palette);
    const contrasts = await measure(targets);
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    const outline = await js(`(async () => {
      const rect=document.querySelector(".pair-code-cell").getBoundingClientRect();
      const decoded=await createImageBitmap(await (await fetch("data:image/png;base64,${data}")).blob());
      const canvas=new OffscreenCanvas(decoded.width,decoded.height).getContext("2d",{willReadFrequently:true});
      canvas.drawImage(decoded,0,0);
      const x=Math.round(rect.left+rect.width/2),y=Math.floor(rect.top);
      const pixel=(at)=>[...canvas.getImageData(x,at,1,1).data];
      return {edge:[pixel(y),pixel(y+1)],inside:pixel(y+4),outside:pixel(y-3)};
    })()`);
    contrasts.codeOutline = Math.max(...outline.edge.map((edge) => Math.min(ratio(edge, outline.inside), ratio(edge, outline.outside))));
    await js('document.querySelector(".pair-submit").disabled=false');
    contrasts.enabledPair = (await measure({ pair: targets.pair })).pair;
    await js('document.querySelector(".pair-submit").disabled=true');
    results.push({ mode, style, palette, contrasts });
  }
  await writeFile(join(pics, "contrast.json"), JSON.stringify(results, null, 2) + "\n");
  const failures = results.flatMap(({ mode, style, palette, contrasts }) => Object.entries(contrasts)
    .filter(([label, value]) => value < (label === "codeOutline" ? 3 : 4.5))
    .map(([label, value]) => `${mode}/${style}/${palette} ${label} ${value.toFixed(2)}`));
  assert.deepEqual(failures, [], "Pairing contrast");

  const read = () => js('[...document.querySelectorAll(".pair-code-cell")].map(el=>el.value).join("")');
  await js(`(() => {
    const data = new DataTransfer();
    data.setData("text/plain","123456");
    document.querySelectorAll(".pair-code-cell")[3].dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
  })()`);
  await until(async () => (await read()) === "123456", "six digits pasted");
  assert.equal(await js('document.querySelector(".pair-submit").disabled'), false);
  await js('document.querySelector(".pair-code-cell").focus()');
  await cdp("Input.insertText", { text: "9" });
  await until(async () => (await read()) === "923456", "digit replaced");
  const index = () => js('[...document.querySelectorAll(".pair-code-cell")].indexOf(document.activeElement)');
  assert.equal(await index(), 1);
  for (let press = 0; press < 2; press++) {
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  }
  assert.equal(await index(), 0);
  assert.equal(await js('document.querySelector(".pair-submit").disabled'), true);
  await js('document.querySelector(".pair-more summary").click()');
  assert.equal(await js('document.querySelector(".pair-more").open'), true);
  console.log("PASS: 20 Join screenshots, 48 palette contrast combinations, keyboard entry and paste in " + pics);
}
