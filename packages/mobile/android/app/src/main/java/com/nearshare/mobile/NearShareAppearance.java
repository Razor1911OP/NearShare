package com.nearshare.mobile;

import android.os.Build;
import android.os.BatteryManager;
import android.os.PowerManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "NearShareAppearance")
public final class NearShareAppearance extends Plugin {
    private final BroadcastReceiver powerChanges = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { notifyListeners("motionChange", motionState()); }
    };

    @Override public void load() {
        IntentFilter filter = new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        filter.addAction(Intent.ACTION_BATTERY_LOW);
        filter.addAction(Intent.ACTION_BATTERY_OKAY);
        ContextCompat.registerReceiver(getContext(), powerChanges, filter, ContextCompat.RECEIVER_EXPORTED);
    }

    @Override protected void handleOnDestroy() { getContext().unregisterReceiver(powerChanges); }

    private JSObject motionState() {
        var power = getContext().getSystemService(PowerManager.class);
        var battery = getContext().getSystemService(BatteryManager.class);
        int level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        JSObject result = new JSObject();
        result.put("saver", power.isPowerSaveMode());
        result.put("low", level >= 0 && level <= 15 && !battery.isCharging());
        return result;
    }

    @PluginMethod public void motion(PluginCall call) { call.resolve(motionState()); }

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
