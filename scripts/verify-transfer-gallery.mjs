import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const palettes = ["orange", "green", "cyan", "purple", "red", "yellow", "indigo", "teal", "rose", "slate", "lime", "copper"];
const lum = ([r, g, b]) => [r, g, b].map((component) => component / 255)
  .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (left, right) => (Math.max(lum(left), lum(right)) + 0.05) / (Math.min(lum(left), lum(right)) + 0.05);

export async function verifyTransferGallery({ cdp, js, until, viewport, pics }) {
  const readings = [];
  function choose(label, value) {
    return js(`(() => {
      const select=[...document.querySelectorAll('main label')].find(node=>node.firstChild.textContent.trim()===${JSON.stringify(label)}).querySelector("select");
      select.value=${JSON.stringify(value)};
      select.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
  }
  await until(() => js('Boolean(document.querySelector(".ns-frame .dune-ridges"))'), "Dune scene");
  for (const [width, height] of [[360, 800], [1280, 800]]) {
    await viewport(width, height, width === 360);
    for (const mode of ["light", "dark"]) {
      await choose("Theme", mode);
      for (const style of ["material", "glass"]) {
        await choose("Style", style);
        for (const palette of palettes) {
          await choose("Palette", palette);
          await until(() => js(`document.documentElement.dataset.accent==="${palette}"&&document.documentElement.dataset.style==="${style}"&&document.documentElement.classList.contains("dark")===${mode === "dark"}`), "palette controls");
          await wait(40);
          assert.ok(await js("document.documentElement.scrollWidth <= innerWidth+1"), "Gallery overflows");
          const screenshot = await cdp("Page.captureScreenshot", { format: "webp", quality: 86 });
          const name = `${width}x${height}-${mode}-${style}-${palette}`;
          await writeFile(join(pics, name + ".webp"), Buffer.from(screenshot.data, "base64"));
          if (width !== 1280) continue;
          // Use the rendered image to include the glass highlight and gradient in the sample.
          const colors = await js(`(async () => {
            const image=new Image();
            image.src="data:image/webp;base64,${screenshot.data}";
            await image.decode();
            const canvas=document.createElement("canvas");
            canvas.width=image.width;canvas.height=image.height;
            const ctx=canvas.getContext("2d",{willReadFrequently:true});
            ctx.drawImage(image,0,0);
            const pixel=(x,y)=>[...ctx.getImageData(Math.floor(x),Math.floor(y),1,1).data];
            return ["Sending","Low space","Critical space"].map(label => {
              const box=document.querySelector('[role="progressbar"][aria-label="'+label+'"]').getBoundingClientRect();
              const progress=Number(document.querySelector('[role="progressbar"][aria-label="'+label+'"]').getAttribute("aria-valuenow"))/100;
              const center=box.top+box.height/2;
              const track=pixel(box.left+box.width*Math.min(.995,(progress+1)/2),center);
              return [label,track,...[.12,.46,.8].map(point=>pixel(box.left+box.width*progress*point,center))];
            });
          })()`);
          readings.push({ name, meters: colors.map(([label, track, ...fills]) => ({
            label, contrast: Math.min(...fills.map((fill) => contrast(track, fill))),
          })) });
        }
      }
    }
  }
  await writeFile(join(pics, "meter-contrast.json"), JSON.stringify(readings, null, 2));
  const failures = readings.flatMap(({ name, meters }) => meters.filter((meter) => meter.contrast < 3)
    .map((meter) => ({ name, ...meter })));
  assert.deepEqual(failures, [], "Rendered fill contrast");
  console.log("PASS: 96 gallery screenshots and rendered progress contrast across all 48 themes");
}
