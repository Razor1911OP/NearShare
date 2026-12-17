import { Capacitor, registerPlugin } from "@capacitor/core";

const bridge = registerPlugin<{
  wallpaper(): Promise<{ light: string; dark: string }>;
}>("NearShareAppearance");

export const appearanceBridge = () => Capacitor.isPluginAvailable("NearShareAppearance") ? bridge : undefined;
