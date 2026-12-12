import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DiscoveredHost } from "../shell/platform";
import type { StagedFile } from "@nearshare/shared/upload";

type Shared = { id: string; name: string; size: number; type?: string; relativePath?: string; uri?: string };
const bridge = registerPlugin<{
  addListener(event: "sharedFiles", listener: (data: { files: Shared[] }) => void): Promise<PluginListenerHandle>;
  addListener(event: "shareError", listener: (data: { message: string }) => void): Promise<PluginListenerHandle>;
  chooseFolder(options: { remember: boolean }): Promise<void>;
  chooseFiles(options: { remember: boolean }): Promise<void>;
  reopenFiles(options: { files: { uri: string; name: string; relativePath: string; bytes: number }[] }): Promise<{ files: Shared[] }>;
  discover(): Promise<{ hosts: DiscoveredHost[] }>;
  download(options: { url: string; name: string }): Promise<void>;
  beginPrivateDownload(options: { name: string }): Promise<{ id?: string }>;
  writePrivateDownload(options: { id: string; base64: string }): Promise<void>;
  finishPrivateDownload(options: { id: string; complete: boolean }): Promise<void>;
  release(options: { id: string }): Promise<void>;
  readChunk(options: { id: string; start: number; length: number }): Promise<{ base64: string }>;
  digest(options: { id: string }): Promise<{ sha256: string }>;
}>("NearShareFiles");

export const hasNativeDiscovery = () => (typeof window !== "undefined" && Boolean(window.nearShareDesktop)) || Capacitor.isPluginAvailable("NearShareFiles");
export const discoverHosts = async () => window.nearShareDesktop?.discover() ?? (await bridge.discover()).hosts;
export const hasNativePrivateDownload = () => Capacitor.isPluginAvailable("NearShareFiles");

export async function nativePrivateDownload(name: string): Promise<WritableStream<Uint8Array> | null> {
  const { id } = await bridge.beginPrivateDownload({ name });
  if (!id) return null;
  return new WritableStream({
    async write(chunk) {
      const size = 1024 * 1024;
      for (let index = 0; index < chunk.length; index += size) {
        let binary = "";
        for (const byte of chunk.subarray(index, index + size)) binary += String.fromCharCode(byte);
        await bridge.writePrivateDownload({ id, base64: btoa(binary) });
      }
    },
    close: () => bridge.finishPrivateDownload({ id, complete: true }),
    abort: () => bridge.finishPrivateDownload({ id, complete: false }),
  });
}

export function nativeDownload(url: string, name: string) {
  return Capacitor.isPluginAvailable("NearShareFiles")
    ? bridge.download({ url: new URL(url, location.href).href, name })
    : null;
}

export function releaseStagedFile({ file }: StagedFile) {
  if (!(file instanceof Blob)) void file.release?.().catch(() => {});
}

export function chooseNativeFolder(remember: boolean) {
  return bridge.chooseFolder({ remember });
}

export function chooseNativeFiles(remember: boolean) {
  return bridge.chooseFiles({ remember });
}

export async function reopenNativeFiles(files: { uri: string; name: string; relativePath: string; bytes: number }[]) {
  return (await bridge.reopenFiles({ files })).files.map(toStaged);
}

function toStaged({ id, name, size, uri, type = "", relativePath = name }: Shared): StagedFile {
  return {
    relativePath, sourceUri: uri,
    file: {
      name, size, type, lastModified: 0,
      async slice(start: number, end: number) {
        const { base64 } = await bridge.readChunk({ id, start, length: end - start });
        const binary = atob(base64);
        const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
        return new Blob([bytes]);
      },
      release: () => bridge.release({ id }),
      async digest() { return (await bridge.digest({ id })).sha256; },
    },
  };
}

export async function listenForSharedFiles(stage: (files: StagedFile[]) => void, error: (message: string) => void) {
  if (!Capacitor.isPluginAvailable("NearShareFiles")) return;
  const [files, failures] = await Promise.all([
    bridge.addListener("sharedFiles", ({ files }) => stage(files.map(toStaged))),
    bridge.addListener("shareError", ({ message }) => error(message)),
  ]);
  return () => { void files.remove(); void failures.remove(); };
}
