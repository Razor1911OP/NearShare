import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type MotionPower = { saver: boolean; low: boolean };

const bridge = registerPlugin<{
  wallpaper(): Promise<{ light: string; dark: string }>;
  motion(): Promise<MotionPower>;
  addListener(event: "motionChange", handler: (state: MotionPower) => void): Promise<PluginListenerHandle>;
}>("NearShareAppearance");

export const appearanceBridge = () => Capacitor.isPluginAvailable("NearShareAppearance") ? bridge : undefined;
