import { access, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const platform = process.argv[2] || "android";
if (!["android", "ios"].includes(platform)) throw new Error("Choose android or ios.");
const ui = new URL("../ui/", import.meta.url);
const uiRequire = createRequire(new URL("package.json", ui));
execFileSync(process.execPath, [uiRequire.resolve("next/dist/bin/next"), "build"], {
  cwd: fileURLToPath(ui),
  env: { ...process.env, NEARSHARE_UI_CLIENT_ONLY: "1",
    NEXT_PUBLIC_NEARSHARE_ANDROID_HOST_UI: platform === "android" && process.argv.includes("--host-preview") ? "1" : "0" },
  stdio: "inherit",
});
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("@capacitor/cli/package.json")), "bin", "capacitor");
const cap = (command) => execFileSync(process.execPath, [cli, command, platform], { stdio: "inherit" });
const installed = await access(new URL(`./${platform}/`, import.meta.url)).then(() => true, () => false);
if (!installed) cap("add");
if (platform === "ios") {
  const plist = new URL("./ios/App/App/Info.plist", import.meta.url);
  const xml = await readFile(plist, "utf8");
  const descriptions = [];
  if (!xml.includes("<key>NSLocalNetworkUsageDescription</key>")) {
    descriptions.push("<key>NSLocalNetworkUsageDescription</key><string>Connect to your NearShare host on this network.</string>");
  }
  if (!xml.includes("<key>NSCameraUsageDescription</key>")) {
    descriptions.push("<key>NSCameraUsageDescription</key><string>Take a photo to send to the NearShare inbox.</string>");
  }
  if (!xml.includes("<key>NSAppTransportSecurity</key>")) {
    descriptions.push("<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>");
  }
  if (descriptions.length) await writeFile(plist, xml.replace(/<\/dict>\s*<\/plist>/, descriptions.join("\n") + "\n</dict>\n</plist>"));
}
cap("sync");
