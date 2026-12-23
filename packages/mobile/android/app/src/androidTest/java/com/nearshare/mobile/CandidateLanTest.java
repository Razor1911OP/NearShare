package com.nearshare.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.os.SystemClock;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import com.nearshare.host.RunningHost;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 26)
public class CandidateLanTest {
    @Test public void lanHasItsOwnListenerAndRejectsHostAdministrationAndSelfPairing() throws Exception {
        try (var scenario = launch(false, false)) {
            try {
                RunningHost host = awaitHost();
                assertTrue(!host.getUrl().equals(host.getLanUrl()));
                assertEquals(200, request(host.getLanUrl() + "/api/health", null, null));
                assertEquals(302, request(host.getLanUrl() + "/", null, null));
                assertEquals(200, request(host.getLanUrl() + "/join", null, null));
                assertEquals(403, request(host.getLanUrl() + "/api/admin/state", host.getAdmin(), null));
                assertEquals(200, request(host.getUrl() + "/api/admin/state", host.getAdmin(), null));
                assertEquals(403, request(host.getLanUrl() + "/api/pair", null, "{\"code\":\"000000\"}"));
            } finally {
                stop(scenario);
            }
        }
    }

    @Test public void externalTransferFixture() throws Exception {
        var arguments = InstrumentationRegistry.getArguments();
        String run = arguments.getString("fixtureRun", "");
        Assume.assumeTrue(run.matches("[a-f0-9]{16}"));
        boolean privateMode = "1".equals(arguments.getString("fixturePrivate"));
        boolean emulatorForward = "1".equals(arguments.getString("fixtureForward"));
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var state = context.getFilesDir().toPath().resolve("host-test-" + run + ".json");
        var stopSignal = context.getFilesDir().toPath().resolve("host-test-" + run + ".stop");
        try (var scenario = launch(privateMode, emulatorForward)) {
            try {
                RunningHost host = awaitHost();
                String details = new JSONObject().put("url", host.getLanUrl()).put("port", host.getPort())
                    .put("admin", host.getAdmin()).toString();
                Files.write(state, details.getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.CREATE_NEW);
                long until = SystemClock.elapsedRealtime() + 900_000;
                while (!Files.exists(stopSignal) && SystemClock.elapsedRealtime() < until) SystemClock.sleep(500);
                assertTrue("Finish the Android transfer test within 15 minutes", Files.exists(stopSignal));
            } finally {
                Files.deleteIfExists(state);
                Files.deleteIfExists(stopSignal);
                stop(scenario);
            }
        }
    }

    private static ActivityScenario<MainActivity> launch(boolean privateMode, boolean fixture) {
        var scene = ActivityScenario.launch(MainActivity.class);
        scene.onActivity(activity -> activity.startForegroundService(new Intent(activity, CandidateHostService.class)
            .putExtra(CandidateHostService.LAN, true)
            .putExtra(CandidateHostService.PRIVATE, privateMode)
            .putExtra(CandidateHostService.ALLOW_LOOPBACK_FIXTURE, fixture)));
        return scene;
    }

    private static RunningHost awaitHost() {
        long until = SystemClock.elapsedRealtime() + 35_000;
        while (CandidateHostService.instrumentedHost == null && SystemClock.elapsedRealtime() < until) SystemClock.sleep(50);
        var host = CandidateHostService.instrumentedHost;
        assertNotNull("Connect a Wi-Fi network or enable the hotspot before testing", host);
        return host;
    }

    private static void stop(ActivityScenario<MainActivity> scene) {
        scene.onActivity(activity -> activity.startService(new Intent(activity, CandidateHostService.class)
            .setAction(CandidateHostService.STOP)));
        long until = SystemClock.elapsedRealtime() + 5_000;
        while (CandidateHostService.instrumentedHost != null && SystemClock.elapsedRealtime() < until) SystemClock.sleep(50);
    }

    private static int request(String url, String token, String body) throws Exception {
        URL target = new URL(url);
        InetAddress ip = InetAddress.getByName(target.getHost());
        assertTrue(ip.isLoopbackAddress() || ip.isSiteLocalAddress() || ip.isLinkLocalAddress());
        String message = body == null ? "" : body;
        String headers = (body == null ? "GET " : "POST ") + target.getPath() + " HTTP/1.1\r\n"
            + "Host: " + target.getAuthority() + "\r\nConnection: close\r\n"
            + (token == null ? "" : "Authorization: Bearer " + token + "\r\n")
            + "Content-Type: application/json\r\nContent-Length: " + message.length() + "\r\n\r\n";
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(ip, target.getPort()), 3000);
            socket.setSoTimeout(3000);
            socket.getOutputStream().write((headers + message).getBytes(StandardCharsets.UTF_8));
            var reader = new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            return Integer.parseInt(reader.readLine().split(" ")[1]);
        }
    }
}
