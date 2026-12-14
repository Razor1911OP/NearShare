import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ui = new URL("../packages/ui/out/", import.meta.url);
for (const page of ["host.html", "join.html"]) {
  await access(new URL(page, ui)).catch(() => { throw new Error("Build the static UI first with pnpm build."); });
}
const root = await mkdtemp(join(tmpdir(), "nearshare-fresh-test-"));
const inbox = join(root, "inbox");
const link = join(root, "local-admin-link.txt");
const shortcut = join(root, "Open Local Host.url");
const child = spawn(process.execPath, ["packages/host/server.js"], {
  cwd: new URL("../", import.meta.url),
  env: {
    ...process.env,
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    DEVICE_HOST: "",
    NEARSHARE_DEV_ALLOW_SELF_PAIR: "",
    NEARSHARE_UI_DIR: fileURLToPath(ui),
    NEARSHARE_INBOX: inbox,
    NEARSHARE_ADMIN_LINK_FILE: link,
    LOG_LEVEL: "warn",
  },
  stdio: ["ignore", "ignore", "inherit"],
  windowsHide: true,
});
const exited = once(child, "exit");
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  let dashboard;
  for (let attempt = 0; attempt < 120 && !dashboard; attempt++) {
    if (child.exitCode !== null) throw new Error("The isolated NearShare host stopped during startup.");
    try { dashboard = new URL(await readFile(link, "utf8")); }
    catch { await delay(100); }
  }
  if (!dashboard) throw new Error("The isolated NearShare host did not become ready.");
  dashboard.hostname = "127.0.0.1";
  const token = new URLSearchParams(dashboard.hash.slice(1)).get("admin");
  const headers = { Authorization: `Bearer ${token}` };
  const [info, history, state] = await Promise.all([
    fetch(dashboard.origin + "/api/info").then((response) => response.json()),
    fetch(dashboard.origin + "/api/history", { headers }).then((response) => response.json()),
    fetch(dashboard.origin + "/api/admin/state", { headers }).then((response) => response.json()),
  ]);
  if (history.uploads?.length !== 0 || state.devices?.length !== 0 || !state.approval) {
    throw new Error("The isolated host did not start with an empty inbox, no paired devices, and approval enabled.");
  }
  const join = new URL("/join", info.primaryLanUrl);
  await writeFile(shortcut, `[InternetShortcut]\r\nURL=${dashboard.href}\r\n`, { mode: 0o600, flag: "wx" });
  console.log(`NearShare ${info.version} ready with an empty isolated inbox.`);
  console.log(`Local launcher: ${shortcut}`);
  console.log(`Local host: ${dashboard.origin}`);
  console.log(`Phone Join: ${join.href}`);
  console.log(`Test inbox: ${inbox}`);
  console.log("Stop with Ctrl+C. The test inbox is kept for inspection.");
  const [code] = await exited;
  if (code) process.exitCode = code;
} finally {
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  if (child.exitCode === null && child.signalCode === null) stop();
}
