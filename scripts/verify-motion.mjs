import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function verifyMotion({ cdp, js, until, pics, baseline, socket }) {
  if (!baseline) {
    const open = `document.querySelector('[aria-label="Appearance settings"]').click()`;
    await js(open);
    await until(() => js('Boolean(document.querySelector("dialog[open]"))'), "appearance settings");
    const input = '[...document.querySelectorAll("dialog[open] label")].find(label=>label.textContent.includes("Animate background")).querySelector("input")';
    assert.equal(await js(`Boolean(${input})`), true);
    await js(`if (!(${input}).checked) (${input}).click()`);
    await until(() => js('document.documentElement.dataset.waves === "true"'), "wave preference");
    await js('document.querySelector("dialog[open]").close()');
    const motion = await js(`(async()=>{const wave=document.querySelector(".dune-tile");const scene=wave.closest(".dune-scene");
      await new Promise(done=>setTimeout(done,200));const first=getComputedStyle(wave).transform;
      await new Promise(done=>setTimeout(done,450));const style=getComputedStyle(wave);
      return {moves:style.transform!==first,name:style.animationName,play:style.animationPlayState,
        hidden:document.hidden,scrolling:scene.dataset.scrolling,period:style.getPropertyValue("--period"),offset:style.getPropertyValue("--offset")}})()`);
    if (await js('document.documentElement.dataset.effects === "full"')) assert.ok(motion.moves, JSON.stringify(motion));
    await js(open);
    await js(`(${input}).click()`);
    await until(() => js('document.documentElement.dataset.waves === "false"'), "waves disabled");
    assert.equal(await js('document.querySelector(".dune-tile").getAnimations().length'), 0);
    await js(`(${input}).click(); document.querySelector("dialog[open]").close()`);
  }

  const traceEvents = [];
  const finished = new Promise((resolve) => {
    const collect = ({ data }) => {
      const event = JSON.parse(data);
      if (event.method === "Tracing.dataCollected") traceEvents.push(...event.params.value);
      if (event.method === "Tracing.tracingComplete") {
        socket.removeEventListener("message", collect);
        resolve();
      }
    };
    socket.addEventListener("message", collect);
  });
  await cdp("Tracing.start", { categories: "toplevel,blink,devtools.timeline,cc" });
  const result = await js(`(async () => {
    const intervals=[];
    const tasks=[];
    const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(e=>Math.round(e.duration))));
    observer.observe({type:"longtask"});
    const doc=document.scrollingElement;
    doc.style.minHeight="180vh";
    let previous,start;
    await new Promise(done=>requestAnimationFrame(function sample(time) {
      if (previous!==undefined) intervals.push(time-previous);
      previous=time;start??=time;
      if (time-start>1600) done();
      else {
        window.scrollTo(0,Math.floor((1-Math.cos((time-start)/310))*100));
        requestAnimationFrame(sample);
      }
    }));
    observer.disconnect();
    doc.style.removeProperty("min-height");window.scrollTo(0,0);
    intervals.sort((a,b)=>a-b);
    const n=intervals.length;
    return {frames:n,medianInterval:intervals[Math.floor(n*.5)],p95Interval:intervals[Math.floor(n*.95)],longTasks:tasks,dpr:devicePixelRatio};
  })()`);
  await cdp("Tracing.end");
  await finished;
  await writeFile(join(pics, "trace.json"), JSON.stringify({ traceEvents }));
  await writeFile(join(pics, "motion.json"), JSON.stringify(result, null, 2));
  console.log("Chrome headless scroll sample", result);
}
