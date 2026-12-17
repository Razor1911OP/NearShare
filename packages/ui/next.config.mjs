import { fileURLToPath } from "node:url";

const clientOnly = process.env.NEARSHARE_UI_CLIENT_ONLY === "1";

export default {
  output: "export",
  pageExtensions: clientOnly ? ["client.tsx", "tsx", "ts"] : ["host.tsx", "tsx", "ts"],
  ...(clientOnly ? { distDir: "dist/mobile" } : {}),
  images: { unoptimized: true },
  transpilePackages: ["@nearshare/shared"],
  turbopack: { root: fileURLToPath(new URL("../../", import.meta.url)) },
  devIndicators: false,
};
