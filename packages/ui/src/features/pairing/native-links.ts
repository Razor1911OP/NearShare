import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

const bridge = registerPlugin<{
  pending(): Promise<{ url?: string }>;
  hasExternalCamera(): Promise<{ available: boolean }>;
  openExternalCamera(): Promise<void>;
  addListener(
    event: "invitation",
    callback: (link: { url: string }) => void,
  ): Promise<PluginListenerHandle>;
}>("NearShareLinks");
export const nativeLinks = () =>
  Capacitor.isPluginAvailable("NearShareLinks") ? bridge : undefined;
