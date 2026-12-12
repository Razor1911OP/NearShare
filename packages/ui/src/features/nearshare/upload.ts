import { apiUrl, getServerBase } from "./server-url";
import { authorizedFetch } from "./client-session";
export type { StagedFile } from "@nearshare/shared/upload";

export async function downloadUrl(uploadId: string, relativePath: string) {
  const base = getServerBase();
  const response = await authorizedFetch(base, apiUrl("/api/download-ticket", base), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId, relativePath }),
  });
  if (!response.ok) throw new Error("The host denied this download.");
  const { path } = await response.json();
  return apiUrl(path, base);
}

