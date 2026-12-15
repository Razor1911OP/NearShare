import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

const bridge = registerPlugin<{
  pending(): Promise<{ url?: string }>;
  addListener(
    event: "invitation",
    callback: (link: { url: string }) => void,
  ): Promise<PluginListenerHandle>;
}>("NearShareLinks");
export const nativeLinks = () =>
  Capacitor.isPluginAvailable("NearShareLinks") ? bridge : undefined;
