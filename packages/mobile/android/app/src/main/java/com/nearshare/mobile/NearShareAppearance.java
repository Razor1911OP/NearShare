package com.nearshare.mobile;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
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

}
