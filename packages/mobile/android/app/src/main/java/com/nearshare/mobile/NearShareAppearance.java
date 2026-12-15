package com.nearshare.mobile;

import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import java.util.Locale;

@CapacitorPlugin(name = "NearShareAppearance")
public final class NearShareAppearance extends Plugin {
    @PluginMethod
    public void wallpaper(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31) {
            call.unavailable("Wallpaper palettes require Android 12.");
            return;
        }
        JSObject result = new JSObject();
        result.put("light", hex(getContext().getColor(android.R.color.system_accent1_800)));
        result.put("dark", hex(getContext().getColor(android.R.color.system_accent1_200)));
        call.resolve(result);
    }

    private String hex(int value) {
        return String.format(Locale.ROOT, "#%06x", value & 0xFFFFFF);
    }

    @PluginMethod
    public void setLauncherStyle(PluginCall call) {
        String style = call.getString("style", "");
        if (!style.equals("material") && !style.equals("glass")) {
            call.reject("Unknown launcher style.");
            return;
        }
        String app = getContext().getPackageName();
        ComponentName material = new ComponentName(app, app + ".MaterialLauncher");
        ComponentName glass = new ComponentName(app, app + ".GlassLauncher");
        ComponentName show = style.equals("glass") ? glass : material;
        ComponentName hide = style.equals("glass") ? material : glass;
        PackageManager manager = getContext().getPackageManager();
        int flags = PackageManager.DONT_KILL_APP;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                manager.setComponentEnabledSettings(List.of(
                    new PackageManager.ComponentEnabledSetting(show, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, flags),
                    new PackageManager.ComponentEnabledSetting(hide, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, flags)
                ));
            } else {
                manager.setComponentEnabledSetting(show, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, flags);
                manager.setComponentEnabledSetting(hide, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, flags);
            }
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Android could not update the launcher icon.", error);
        }
    }
}
