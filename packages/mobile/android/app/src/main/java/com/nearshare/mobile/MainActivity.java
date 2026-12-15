package com.nearshare.mobile;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        registerPlugin(NearShareInbox.class);
        registerPlugin(NearShareAppearance.class);
        registerPlugin(NearShareLinks.class);
        registerPlugin(ShareReceiver.class);
        registerPlugin(NearShareNetwork.class);
        registerPlugin(TransferHistory.class);
        super.onCreate(state);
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
