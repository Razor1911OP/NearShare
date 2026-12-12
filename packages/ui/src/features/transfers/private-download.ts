import { hasNativePrivateDownload, nativePrivateDownload } from "../files/native-files";
import { authorizedFetch } from "../nearshare/client-session";
import { nativeTransfer } from "../nearshare/native-network";
import { apiUrl } from "../nearshare/server-url";

type Picker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
const browserPicker = () => (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;

export function canSavePrivateDownload() {
  return typeof window !== "undefined" && Boolean(window.nearShareVault?.beginPrivateDownload ||
    hasNativePrivateDownload() || browserPicker());
}

async function choosePrivateDestination(name: string) {
  if (hasNativePrivateDownload()) return nativePrivateDownload(name);
  const vault = window.nearShareVault;
  if (vault?.beginPrivateDownload && vault.writePrivateDownload && vault.finishPrivateDownload) {
    const id = await vault.beginPrivateDownload(name);
    if (!id) return null;
    return new WritableStream<Uint8Array>({
      write: (chunk) => vault.writePrivateDownload!(id, chunk),
      close: () => vault.finishPrivateDownload!(id, true),
      abort: () => vault.finishPrivateDownload!(id, false),
    });
  }
  const picker = browserPicker();
  if (!picker) throw new Error("This browser does not support saving Private downloads.");
  const output = await picker.call(window, { suggestedName: name });
  return await output.createWritable() as WritableStream<Uint8Array>;
}

export async function savePrivateDownload(base: string, uploadId: string, file: { originalName: string; relativePath: string; bytes: number }) {
  const sink = await choosePrivateDestination(file.originalName);
  if (!sink) return false;
  let stopTransfer: (() => void) | undefined;
  try {
    stopTransfer = await nativeTransfer();
    const response = await authorizedFetch(base, apiUrl("/api/client/private-download", base), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId, relativePath: file.relativePath }),
    });
    if (!response.ok || !response.body || response.headers.get("Content-Length") !== String(file.bytes)) {
      await response.body?.cancel();
      throw new Error("The Private download no longer matches the inbox entry.");
    }
    await response.body.pipeTo(sink);
    return true;
  } catch (error) {
    await sink.abort().catch(() => {});
    throw error;
  } finally {
    stopTransfer?.();
  }
}
