package com.nearshare.mobile;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.nearshare.host.RunningHost;

/** The browser export never receives this app-only foreground host bridge. */
@CapacitorPlugin(name = "NearShareHost")
public final class NearShareHost extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());

    private boolean localPage() {
        String url = getBridge().getWebView().getUrl();
        if (url == null) return false;
        Uri parsed = Uri.parse(url);
        return "http".equals(parsed.getScheme()) && "localhost".equals(parsed.getAuthority());
    }

    private void resolve(PluginCall call) {
        JSObject state = new JSObject();
        boolean available = BuildConfig.HOST_UI_ENABLED && Build.VERSION.SDK_INT >= 26;
        state.put("available", available);
        RunningHost host = available ? CandidateHostService.instrumentedHost : null;
        state.put("hosting", host != null);
        if (host != null) {
            JSObject identity = new JSObject();
            identity.put("token", host.getAdmin());
            identity.put("id", host.getId());
            identity.put("base", host.getUrl());
            state.put("identity", identity);
        }
        call.resolve(state);
    }

    @PluginMethod public void info(PluginCall call) {
        main.post(() -> { if (localPage()) resolve(call); else call.reject("Open the NearShare app to manage hosting."); });
    }

    @PluginMethod public void startHost(PluginCall call) {
        main.post(() -> {
            if (!BuildConfig.HOST_UI_ENABLED || Build.VERSION.SDK_INT < 26 || !localPage()) {
                call.reject("Android hosting is unavailable in this build.");
                return;
            }
            if (CandidateHostService.instrumentedHost != null) { resolve(call); return; }
            try {
                getActivity().startForegroundService(new Intent(getContext(), CandidateHostService.class)
                    .putExtra(CandidateHostService.LAN, true).putExtra(CandidateHostService.DASHBOARD, true));
                awaitRole(call, true, SystemClock.elapsedRealtime() + 25_000);
            } catch (RuntimeException error) {
                call.reject("Keep NearShare visible while starting hosting.", error);
            }
        });
    }

    @PluginMethod public void stopHost(PluginCall call) {
        main.post(() -> {
            if (!BuildConfig.HOST_UI_ENABLED || !localPage()) { call.reject("Hosting is unavailable."); return; }
            getContext().stopService(new Intent(getContext(), CandidateHostService.class));
            awaitRole(call, false, SystemClock.elapsedRealtime() + 5500);
        });
    }

    private void awaitRole(PluginCall call, boolean hosting, long deadline) {
        if (!localPage()) { call.reject("The local app page closed."); return; }
        if ((CandidateHostService.instrumentedHost != null) == hosting) { resolve(call); return; }
        if (SystemClock.elapsedRealtime() >= deadline) {
            String message = CandidateHostService.launchError;
            call.reject(message == null ? "The hosting service did not respond." : message);
            return;
        }
        main.postDelayed(() -> awaitRole(call, hosting, deadline), 200);
    }
}
