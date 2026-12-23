package com.nearshare.mobile;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import androidx.annotation.RequiresApi;
import androidx.javascriptengine.JavaScriptIsolate;
import androidx.javascriptengine.JavaScriptSandbox;
import com.nearshare.host.OpaqueProvider;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Runs the same OPAQUE library as Fastify in the Android WebView provider's isolated engine. */
@RequiresApi(26)
final class AndroidOpaqueProvider implements OpaqueProvider {
    private static final int TIMEOUT_SECONDS = 12;
    private final SecureRandom random = new SecureRandom();
    private final JavaScriptSandbox sandbox;
    private final JavaScriptIsolate isolate;

    AndroidOpaqueProvider(Context context) throws Exception {
        if (!JavaScriptSandbox.isSupported()) throw new IllegalStateException("Android Private hosting needs an updated WebView.");
        var connecting = JavaScriptSandbox.createConnectedInstanceAsync(context.getApplicationContext());
        try {
            sandbox = connecting.get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        } catch (Exception error) {
            connecting.cancel(true);
            throw error;
        }
        try {
            for (String feature : new String[] {
                JavaScriptSandbox.JS_FEATURE_EVALUATE_FROM_FD,
                JavaScriptSandbox.JS_FEATURE_PROMISE_RETURN,
                JavaScriptSandbox.JS_FEATURE_PROVIDE_CONSUME_ARRAY_BUFFER,
                JavaScriptSandbox.JS_FEATURE_WASM_COMPILATION
            }) {
                if (!sandbox.isFeatureSupported(feature)) throw new IllegalStateException("WebView lacks a required Private hosting feature.");
            }
            isolate = sandbox.createIsolate();
            try (AssetFileDescriptor asset = context.getAssets().openFd("host-opaque.nearsharejs")) {
                isolate.evaluateJavaScriptAsync(asset).get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
            }
        } catch (Exception error) {
            sandbox.close();
            throw error;
        }
    }

    @Override public String invite(String code) { return evaluate("invite", code); }
    @Override public String start(String login) { return evaluate("start", login); }
    @Override public String finish(String login) { return evaluate("finish", login); }

    private synchronized String evaluate(String operation, String value) {
        if (value.length() > 2048) throw new IllegalArgumentException("Invalid OPAQUE input.");
        String name = UUID.randomUUID().toString();
        byte[] fresh = new byte[4096];
        random.nextBytes(fresh);
        try {
            isolate.provideNamedData(name, fresh);
            JSONObject input = new JSONObject();
            input.put("op", operation);
            input.put("value", value);
            input.put("entropy", name);
            input.put("id", UUID.randomUUID().toString());
            String result = isolate.evaluateJavaScriptAsync("globalThis.nearshareOpaque(" + input + ")")
                .get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
            if (result.isEmpty() || result.length() > 4096) throw new IllegalStateException("Invalid OPAQUE output.");
            return result;
        } catch (Exception error) {
            // Avoid copying code, challenge or key material into runtime logs.
            throw new IllegalStateException("Android OPAQUE operation failed.");
        } finally {
            Arrays.fill(fresh, (byte) 0);
        }
    }

    @Override public synchronized void close() {
        try { isolate.close(); } finally { sandbox.close(); }
    }
}
