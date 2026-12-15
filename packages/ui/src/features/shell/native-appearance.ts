import { Capacitor, registerPlugin } from "@capacitor/core";

const bridge = registerPlugin<{
  wallpaper(): Promise<{ light: string; dark: string }>;
  setLauncherStyle(options: { style: "glass" | "material" }): Promise<void>;
}>("NearShareAppearance");

export const appearanceBridge = () => Capacitor.isPluginAvailable("NearShareAppearance") ? bridge : undefined;
