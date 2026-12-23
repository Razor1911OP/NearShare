import { apiUrl, getServerBase } from "./server-url";
import { authorizedFetch } from "./client-session";
import { hostBaseFor } from "./native-host";
export type { StagedFile } from "@nearshare/shared/upload";

export async function downloadUrl(uploadId: string, relativePath: string, hostToken?: string) {
  const base = hostToken ? hostBaseFor(hostToken) : getServerBase();
  const route = apiUrl("/api/download-ticket", base);
  const options: RequestInit = {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId, relativePath }),
  };
  const response = hostToken ? await fetch(route, {
    ...options, redirect: "error", headers: { "Content-Type": "application/json", Authorization: `Bearer ${hostToken}` },
  }) : await authorizedFetch(base, route, options);
  if (response.status === 404) throw new Error("This file is no longer available.");
  if (!response.ok) throw new Error("The host denied this download.");
  const { path } = await response.json();
  return apiUrl(path, base);
}

