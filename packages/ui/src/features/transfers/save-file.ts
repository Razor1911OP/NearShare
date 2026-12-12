import { toast } from "sonner";
import { nativeDownload } from "../files/native-files";
import { clientSession } from "../nearshare/client-session";
import { getServerBase } from "../nearshare/server-url";
import type { TransferFile } from "../nearshare/types";
import { downloadUrl } from "../nearshare/upload";
import { savePrivateDownload } from "./private-download";

export async function saveTransferFile(uploadId: string, file: TransferFile, hostToken?: string) {
  const base = getServerBase();
  if (!hostToken && clientSession(base)?.sessionKey) {
    if (await savePrivateDownload(base, uploadId, file)) toast.success("Private download saved");
    return;
  }
  const url = await downloadUrl(uploadId, file.relativePath, hostToken);
  const task = nativeDownload(url, file.originalName);
  if (task) { await task; toast.success("Download started"); }
  else if (!hostToken && window.nearShareVault?.download) await window.nearShareVault.download(new URL(url, location.href).href);
  else window.location.assign(url);
}
