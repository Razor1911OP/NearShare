package com.nearshare.mobile;

import android.os.Bundle;
import android.os.Build;
import android.os.PowerManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean keyboardVisible;

    @Override public void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT < 30 || getDisplay() == null) return;
        var display = getDisplay();
        var current = display.getMode();
        float preferred = 0;
        if (!getSystemService(PowerManager.class).isPowerSaveMode()) {
            for (var mode : display.getSupportedModes()) {
                if (mode.getPhysicalWidth() == current.getPhysicalWidth() && mode.getPhysicalHeight() == current.getPhysicalHeight()) {
                    preferred = Math.max(preferred, mode.getRefreshRate());
                }
            }
        }
        var attributes = getWindow().getAttributes();
        if (attributes.preferredRefreshRate != preferred) {
            attributes.preferredRefreshRate = preferred;
            getWindow().setAttributes(attributes);
        }
    }

    @Override
    public void onCreate(Bundle state) {
        registerPlugin(NearShareInbox.class);
        registerPlugin(NearShareInboxStorage.class);
        registerPlugin(NearShareAppearance.class);
        registerPlugin(NearShareLinks.class);
        registerPlugin(ShareReceiver.class);
        registerPlugin(NearShareNetwork.class);
        registerPlugin(NearShareHost.class);
        registerPlugin(TransferHistory.class);
        super.onCreate(state);
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, insets) -> {
            boolean visible = insets.isVisible(WindowInsetsCompat.Type.ime());
            if (keyboardVisible != visible) {
                keyboardVisible = visible;
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('nearshare:keyboard', {detail:" + visible + "}))",
                    null
                );
            }
            return ViewCompat.onApplyWindowInsets(view, insets);
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('nearshare:back', {cancelable:true}))",
                    result -> {
                        if ("false".equals(result)) return;
                        setEnabled(false);
                        try { getOnBackPressedDispatcher().onBackPressed(); }
                        finally { setEnabled(true); }
                    }
                );
            }
        });
    }
}
