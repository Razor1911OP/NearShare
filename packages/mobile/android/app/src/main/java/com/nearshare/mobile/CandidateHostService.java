package com.nearshare.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.RequiresApi;
import com.nearshare.host.MainKt;
import com.nearshare.host.RunningHost;
import com.nearshare.host.HostInbox;
import com.nearshare.host.OpaqueProvider;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import android.os.SystemClock;

/** Instrumented hosting canary. The Android Devices card has no entry point to this service. */
public final class CandidateHostService extends Service {
    static final String STOP = "com.nearshare.mobile.STOP_CANDIDATE_HOST";
    static final String PRIVATE = "com.nearshare.mobile.CANDIDATE_PRIVATE";
    static final String LAN = "com.nearshare.mobile.CANDIDATE_LAN";
    static final String ALLOW_LOOPBACK_FIXTURE = "com.nearshare.mobile.CANDIDATE_LOOPBACK_FIXTURE";
    static final String DASHBOARD = "com.nearshare.mobile.HOST_DASHBOARD";
    private static final int NOTICE = 1088;
    private static final String CHANNEL = "nearshare-candidate-host";
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean starting;
    private volatile boolean closing;
    private volatile RunningHost engine;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;
    private long activeUntil;
    // The test process uses this service in the same application process.
    static volatile String localUrl;
    static volatile RunningHost instrumentedHost;
    static volatile boolean launching;
    static volatile String launchError;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction()) || Build.VERSION.SDK_INT < 26) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!starting && engine == null && !closing) {
            starting = true;
            boolean lan = intent.getBooleanExtra(LAN, false);
            boolean dashboard = intent.getBooleanExtra(DASHBOARD, false);
            if (dashboard && !BuildConfig.HOST_UI_ENABLED) {
                stopSelf();
                return START_NOT_STICKY;
            }
            launching = true;
            launchError = null;
            try { foreground(lan); }
            catch (RuntimeException denied) {
                launchError = "Android could not start the hosting notification.";
                stopSelf();
                return START_NOT_STICKY;
            }
            boolean privateMode = intent.getBooleanExtra(PRIVATE, false);
            boolean fixture = BuildConfig.DEBUG && !dashboard && intent.getBooleanExtra(ALLOW_LOOPBACK_FIXTURE, false);
            worker.execute(() -> startOnWorker(privateMode, lan, fixture, dashboard));
        }
        return START_NOT_STICKY;
    }

    @RequiresApi(26)
    private void foreground(boolean lan) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "NearShare hosting", NotificationManager.IMPORTANCE_LOW));
        Intent stop = new Intent(this, CandidateHostService.class).setAction(STOP);
        PendingIntent action = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notice = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("NearShare hosting")
            .setContentText(lan ? "Available on the local Wi-Fi or hotspot" : "Loopback only")
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Stop hosting", action).build())
            .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTICE, notice);
    }

    @RequiresApi(26)
    private void startOnWorker(boolean privateMode, boolean lan, boolean fixture, boolean dashboard) {
        try {
            int port;
            try (ServerSocket allocation = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
                port = allocation.getLocalPort();
            }
            File inbox = new File(getNoBackupFilesDir(), "hosting-instrumentation");
            RunningHost result = lan ? startLan(privateMode, fixture, dashboard) : privateMode
                ? MainKt.startPrivateLoopbackHost(port, inbox.toPath(), new AndroidOpaqueProvider(this))
                : MainKt.startLoopbackHost(port, inbox.toPath());
            if (closing) { result.close(); return; }
            engine = result;
            main.post(() -> {
                starting = false;
                if (closing) return;
                localUrl = result.getUrl();
                instrumentedHost = result;
                launching = false;
                monitor.run();
            });
        } catch (Exception error) {
            launchError = error instanceof IOException ? error.getMessage() : "The local hosting engine could not start.";
            android.util.Log.e("NearShareHost", "The local host could not start.", error);
            main.post(this::stopSelf);
        }
    }

    @RequiresApi(26)
    private RunningHost startLan(boolean privateMode, boolean fixture, boolean dashboard) throws Exception {
        var adapters = CandidateLan.adapters(this);
        if (adapters.isEmpty()) throw new IOException("Connect Wi-Fi or enable the device hotspot.");
        var addresses = new java.util.ArrayList<com.nearshare.host.LanAddress>();
        for (var adapter : adapters) addresses.add(adapter.address());
        int port = CandidateLan.availablePort(addresses);
        var inbox = NearShareInboxStorage.forHost(this);
        String name = ("NearShare · " + Build.MODEL).replaceAll("[\\r\\n]", " ");
        OpaqueProvider provider = null;
        if (privateMode) provider = new AndroidOpaqueProvider(this);
        else if (dashboard && androidx.javascriptengine.JavaScriptSandbox.isSupported()) {
            provider = new OpaqueProvider() {
                private AndroidOpaqueProvider isolate;
                @Override public synchronized String invite(String code) {
                    if (isolate == null) {
                        try { isolate = new AndroidOpaqueProvider(CandidateHostService.this); }
                        catch (Exception unavailable) { throw new IllegalStateException("Could not start Private pairing."); }
                    }
                    return isolate.invite(code);
                }
                @Override public synchronized String start(String login) { return isolate.start(login); }
                @Override public synchronized String finish(String login) { return isolate.finish(login); }
                @Override public synchronized void close() { if (isolate != null) isolate.close(); }
            };
        }
        RunningHost result = MainKt.startLanHost(port, new File(getNoBackupFilesDir(), "host-inbox").toPath(),
            addresses, name, path -> {
                try { return getAssets().open("public/" + path); }
                catch (IOException missing) { return null; }
            }, new HostInbox() {
                @Override public void prepare(String id, Map<String, Long> files, long remaining) throws Exception {
                    inbox.begin(id, files, remaining, false);
                }
                @Override public void publish(String id, String path, Path source, String sha256) throws Exception {
                    inbox.publish(id, path, source.toFile(), sha256);
                }
                @Override public void finish(String id) { inbox.end(id); }
            }, provider, fixture, dashboard, privateMode);
        worker.scheduleWithFixedDelay(() -> {
            if (!closing) CandidateLan.advertise(adapters, name, result.getPort());
        }, 0, 5, TimeUnit.SECONDS);
        return result;
    }

    private final Runnable monitor = new Runnable() {
        @Override public void run() {
            if (closing) return;
            RunningHost current = engine;
            if (current != null && current.hasActiveTransfers()) activeUntil = SystemClock.elapsedRealtime() + 10_000;
            if (SystemClock.elapsedRealtime() < activeUntil) holdLocks();
            else releaseLocks();
            main.postDelayed(this, 500);
        }
    };

    @SuppressWarnings("deprecation")
    private void holdLocks() {
        try {
            if (cpu == null) {
                cpu = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NearShare:host-transfer");
                cpu.setReferenceCounted(false);
            }
            if (!cpu.isHeld()) cpu.acquire(30_000);
            WifiManager manager = getApplicationContext().getSystemService(WifiManager.class);
            if (manager != null && wifi == null) {
                wifi = manager.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "NearShare:host-transfer");
                wifi.setReferenceCounted(false);
            }
            if (wifi != null && !wifi.isHeld()) wifi.acquire();
        } catch (SecurityException ignored) {
            // The local fixture can still run without radio or wake locks.
        }
    }

    private void releaseLocks() {
        if (wifi != null && wifi.isHeld()) wifi.release();
        if (cpu != null && cpu.isHeld()) cpu.release();
    }

    @Override public void onTaskRemoved(Intent rootIntent) { stopSelf(); }
    @Override public void onTimeout(int startId, int serviceType) { stopSelf(); }

    @Override public void onDestroy() {
        closing = true;
        launching = false;
        localUrl = null;
        instrumentedHost = null;
        main.removeCallbacksAndMessages(null);
        releaseLocks();
        stopForeground(STOP_FOREGROUND_REMOVE);
        worker.execute(() -> {
            RunningHost current = engine;
            engine = null;
            if (current != null) current.close();
        });
        worker.shutdown();
        super.onDestroy();
    }
}
