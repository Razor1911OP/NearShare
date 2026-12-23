import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const outfile = process.argv[2];
if (!outfile) throw new Error("Provide the generated host asset path.");

await build({
  entryPoints: [fileURLToPath(new URL("./host-opaque.mjs", import.meta.url))],
  outfile,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  legalComments: "inline",
  footer: { js: ';"NearShare OPAQUE loaded";' },
});
