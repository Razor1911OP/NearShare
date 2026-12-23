import { Capacitor, registerPlugin } from "@capacitor/core";
import type { DesktopRole } from "../shell/platform";

const bridge = registerPlugin<{
  info(): Promise<DesktopRole & { available: boolean }>;
  startHost(): Promise<DesktopRole>;
  stopHost(): Promise<DesktopRole>;
}>("NearShareHost");

export const androidHostBridge = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("NearShareHost") ? bridge : undefined;

let localHost: { token: string; base: string } | undefined;

export function rememberAndroidHost(identity?: { token: string; base?: string }) {
  localHost = identity?.base && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(identity.base) &&
    Number(new URL(identity.base).port) <= 65535 ? { token: identity.token, base: identity.base } : undefined;
}

export const hostBaseFor = (token?: string) => token && localHost?.token === token ? localHost.base : "";
