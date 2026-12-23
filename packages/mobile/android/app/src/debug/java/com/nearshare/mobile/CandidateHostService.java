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
import java.io.File;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Loopback instrumentation service. No export, deep link, or UI starts it. */
public final class CandidateHostService extends Service {
    static final String STOP = "com.nearshare.mobile.STOP_CANDIDATE_HOST";
    static final String PRIVATE = "com.nearshare.mobile.CANDIDATE_PRIVATE";
    private static final int NOTICE = 1088;
    private static final String CHANNEL = "nearshare-candidate-host";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean starting;
    private volatile boolean closing;
    private volatile RunningHost engine;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;
    // The test process uses this service in the same application process.
    static volatile String localUrl;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction()) || Build.VERSION.SDK_INT < 26) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!starting && engine == null && !closing) {
            starting = true;
            foreground();
            boolean privateMode = intent.getBooleanExtra(PRIVATE, false);
            worker.execute(() -> startOnWorker(privateMode));
        }
        return START_NOT_STICKY;
    }

    @RequiresApi(26)
    private void foreground() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "NearShare hosting test", NotificationManager.IMPORTANCE_LOW));
        Intent stop = new Intent(this, CandidateHostService.class).setAction(STOP);
        PendingIntent action = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notice = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("NearShare hosting test")
            .setContentText("Loopback only")
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Stop hosting", action).build())
            .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTICE, notice);
    }

    @RequiresApi(26)
    private void startOnWorker(boolean privateMode) {
        try {
            int port;
            try (ServerSocket allocation = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
                port = allocation.getLocalPort();
            }
            File inbox = new File(getNoBackupFilesDir(), "hosting-instrumentation");
            RunningHost result = privateMode
                ? MainKt.startPrivateLoopbackHost(port, inbox.toPath(), new AndroidOpaqueProvider(this))
                : MainKt.startLoopbackHost(port, inbox.toPath());
            if (closing) { result.close(); return; }
            engine = result;
            main.post(() -> {
                starting = false;
                if (closing) return;
                localUrl = result.getUrl();
                monitor.run();
            });
        } catch (Exception error) {
            android.util.Log.e("NearShareHost", "The local hosting fixture could not start.", error);
            main.post(this::stopSelf);
        }
    }

    private final Runnable monitor = new Runnable() {
        @Override public void run() {
            if (closing) return;
            RunningHost current = engine;
            if (current != null && current.hasActiveTransfers()) holdLocks();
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
        localUrl = null;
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
