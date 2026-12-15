package com.nearshare.mobile;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NearShareLinks")
public final class NearShareLinks extends Plugin {
    private String pending;

    @Override
    public void load() {
        accept(getActivity().getIntent(), false);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        accept(intent, true);
    }

    private synchronized void accept(Intent intent, boolean notify) {
        Uri uri = intent == null ? null : intent.getData();
        if (uri == null || !Intent.ACTION_VIEW.equals(intent.getAction())
            || !"nearshare".equals(uri.getScheme()) || !"join".equals(uri.getHost())
            || uri.toString().length() > 2200) return;
        if (notify) {
            JSObject data = new JSObject();
            data.put("url", uri.toString());
            notifyListeners("invitation", data, true);
        } else {
            pending = uri.toString();
        }
    }

    @PluginMethod
    public synchronized void pending(PluginCall call) {
        JSObject data = new JSObject();
        if (pending != null) data.put("url", pending);
        pending = null;
        call.resolve(data);
    }
}
