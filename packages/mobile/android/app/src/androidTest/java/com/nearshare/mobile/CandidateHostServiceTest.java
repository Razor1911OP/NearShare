package com.nearshare.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.os.SystemClock;
import androidx.javascriptengine.JavaScriptSandbox;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 26)
public class CandidateHostServiceTest {
    @Test public void standardServerLivesInForegroundService() throws Exception { runService(false); }

    @Test public void privateServerBootsWithItsIsolatedProvider() throws Exception {
        Assume.assumeTrue("Requires Android System WebView JavaScriptEngine", JavaScriptSandbox.isSupported());
        runService(true);
    }

    private void runService(boolean privateMode) throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> activity.startForegroundService(new Intent(activity, CandidateHostService.class)
                .putExtra(CandidateHostService.PRIVATE, privateMode)));
            try {
                long deadline = SystemClock.elapsedRealtime() + 20_000;
                while (CandidateHostService.localUrl == null && SystemClock.elapsedRealtime() < deadline) {
                    SystemClock.sleep(50);
                }
                String url = CandidateHostService.localUrl;
                assertNotNull("The foreground service started its listener", url);
                assertTrue(url.startsWith("http://127.0.0.1:"));
                assertEquals(new URL(url).getPort(), get(url + "/api/health").getInt("port"));
                assertEquals(privateMode, get(url + "/api/info").getBoolean("privatePairing"));
            } finally {
                scenario.onActivity(activity -> activity.startService(new Intent(activity, CandidateHostService.class)
                    .setAction(CandidateHostService.STOP)));
                long deadline = SystemClock.elapsedRealtime() + 5000;
                while (CandidateHostService.localUrl != null && SystemClock.elapsedRealtime() < deadline) {
                    SystemClock.sleep(50);
                }
                assertNull("The Stop action stopped the service", CandidateHostService.localUrl);
            }
        }
    }

    private JSONObject get(String url) throws Exception {
        HttpURLConnection request = (HttpURLConnection) new URL(url).openConnection();
        request.setConnectTimeout(3000);
        request.setReadTimeout(3000);
        try (var body = request.getInputStream()) {
            ByteArrayOutputStream result = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = body.read(buffer)) != -1) result.write(buffer, 0, count);
            return new JSONObject(result.toString("UTF-8"));
        } finally {
            request.disconnect();
        }
    }
}
