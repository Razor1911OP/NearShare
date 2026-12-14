package com.nearshare.mobile;

import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Semaphore;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Comparator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NearShareNetwork")
public class NearShareNetwork extends Plugin {
    private static final String SESSION_KEY = "nearshare-client-session";
    private static final int CONNECT_TIMEOUT_MS = 5000;
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Map<String, ServerSocket> relays = new HashMap<>();
    private final Semaphore connections = new Semaphore(16);
    private int transfers;

    private SecretKey vaultKey() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias(SESSION_KEY)) return (SecretKey) keys.getKey(SESSION_KEY, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(SESSION_KEY,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    @PluginMethod
    public synchronized void writeSession(PluginCall call) {
        try {
            String value = call.getString("value");
            var store = getContext().getSharedPreferences("nearshare-vault", Context.MODE_PRIVATE).edit();
            if (value == null) store.remove(SESSION_KEY);
            else {
                if (value.length() > 8192) { call.reject("Session record too large"); return; }
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, vaultKey());
                String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
                String encrypted = Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
                store.putString(SESSION_KEY, iv + "." + encrypted);
            }
            // The Capacitor plugin thread waits for disk before acknowledging a save or removal.
            if (!store.commit()) throw new IOException("Could not persist the Android session change.");
            call.resolve();
        } catch (Exception error) { call.reject("Android session vault unavailable", error); }
    }

    @PluginMethod
    public synchronized void readSession(PluginCall call) {
        try {
            String value = getContext().getSharedPreferences("nearshare-vault", Context.MODE_PRIVATE).getString(SESSION_KEY, null);
            JSObject result = new JSObject();
            if (value != null) {
                String[] parts = value.split("\\.", 2);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, vaultKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
                result.put("value", new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            }
            call.resolve(result);
        } catch (Exception error) { call.reject("Android session vault unavailable", error); }
    }

    private static InetAddress localAddress(String value) throws IOException {
        if (!value.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) {
            throw new IOException("Android cleartext requires the host's private IPv4 address.");
        }
        String[] fields = value.split("\\.");
        byte[] address = new byte[4];
        for (int i = 0; i < address.length; i++) {
            int octet = Integer.parseInt(fields[i]);
            if (octet > 255) throw new IOException("Invalid host address");
            address[i] = (byte) octet;
        }
        InetAddress result = InetAddress.getByAddress(address);
        if (!result.isSiteLocalAddress()) {
            throw new IOException("Android cleartext requires a private IPv4 address.");
        }
        return result;
    }

    static int routePriority(boolean wifi, boolean localNetwork, boolean onLink) {
        if (localNetwork) return onLink ? 0 : Integer.MAX_VALUE;
        if (wifi) return onLink ? 1 : 2;
        return Integer.MAX_VALUE;
    }

    private record Route(Network network, int priority) {}

    private Socket connect(InetSocketAddress destination) throws IOException {
        ConnectivityManager manager = getContext().getSystemService(ConnectivityManager.class);
        ArrayList<Route> routes = new ArrayList<>();
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null) continue;
            boolean wifi = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            boolean localNetwork = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM &&
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_LOCAL_NETWORK);
            if (!wifi && !localNetwork) continue;
            var properties = manager.getLinkProperties(network);
            boolean onLink = properties != null && properties.getRoutes().stream().anyMatch(route ->
                !route.hasGateway() && route.getDestination().getPrefixLength() > 0 &&
                    route.getDestination().contains(destination.getAddress()));
            int priority = routePriority(wifi, localNetwork, onLink);
            if (priority != Integer.MAX_VALUE) routes.add(new Route(network, priority));
        }
        routes.sort(Comparator.comparingInt(Route::priority));
        long deadline = SystemClock.elapsedRealtime() + CONNECT_TIMEOUT_MS;
        IOException failure = null;
        for (int i = 0; i < routes.size(); i++) {
            long remaining = deadline - SystemClock.elapsedRealtime();
            if (remaining <= 0) break;
            int timeout = (int) Math.max(1, remaining / (routes.size() - i));
            try {
                return connect(routes.get(i).network().getSocketFactory().createSocket(), destination, timeout);
            } catch (IOException error) {
                if (failure == null) failure = error;
            }
        }
        if (failure != null) throw failure;
        throw new IOException("No Wi-Fi or local hotspot route to this host. Use the host's address on the shared network.");
    }

    private static Socket connect(Socket socket, InetSocketAddress destination, int timeout) throws IOException {
        try {
            socket.connect(destination, timeout);
            socket.setTcpNoDelay(true);
            return socket;
        } catch (IOException error) {
            socket.close();
            throw error;
        }
    }

    @PluginMethod
    public void openRelay(PluginCall call) {
        io.execute(() -> {
            try {
                String host = call.getString("host", "");
                int port = call.getInt("port", 0);
                if (port < 1 || port > 65535) throw new IOException("Invalid host port");
                InetSocketAddress destination = new InetSocketAddress(localAddress(host), port);
                String key = destination.toString();
                synchronized (relays) {
                    ServerSocket relay = relays.get(key);
                    if (relay == null || relay.isClosed()) {
                        try (Socket probe = connect(destination)) {
                            if (relays.size() >= 8) throw new IOException("Restart NearShare to clear unused local connections.");
                            relay = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
                            relays.put(key, relay);
                            ServerSocket listener = relay;
                            io.execute(() -> forward(listener, destination));
                        }
                    }
                    JSObject result = new JSObject();
                    result.put("port", relay.getLocalPort());
                    call.resolve(result);
                }
            } catch (Exception error) {
                call.reject(error.toString(), error);
            }
        });
    }

    private void forward(ServerSocket listener, InetSocketAddress destination) {
        while (!listener.isClosed()) {
            try {
                Socket client = listener.accept();
                if (!connections.tryAcquire()) {
                    client.close();
                    continue;
                }
                io.execute(() -> {
                    try (Socket incoming = client; Socket outgoing = connect(destination)) {
                        incoming.setTcpNoDelay(true);
                        var reverse = io.submit(() -> copy(outgoing, incoming));
                        copy(incoming, outgoing);
                        try { reverse.get(); } catch (Exception ignored) {}
                    } catch (IOException ignored) {
                        // The browser retries interrupted uploads with the same session ID.
                    } finally {
                        connections.release();
                    }
                });
            } catch (IOException error) {
                return;
            }
        }
    }

    private static void copy(Socket source, Socket target) {
        try {
            InputStream input = source.getInputStream();
            OutputStream output = target.getOutputStream();
            byte[] buffer = new byte[64 * 1024];
            for (int length; (length = input.read(buffer)) != -1;) output.write(buffer, 0, length);
            target.shutdownOutput();
        } catch (IOException error) {
            try { source.close(); } catch (IOException ignored) {}
            try { target.close(); } catch (IOException ignored) {}
        }
    }

    @PluginMethod
    public synchronized void startTransfer(PluginCall call) {
        try {
            if (transfers == 0) {
                Intent service = new Intent(getContext(), TransferService.class);
                if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(service);
                else getContext().startService(service);
            }
            transfers++;
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Android could not start the transfer service.", error);
        }
    }

    @PluginMethod
    public synchronized void finishTransfer(PluginCall call) {
        if (transfers > 0 && --transfers == 0) {
            getContext().stopService(new Intent(getContext(), TransferService.class));
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (relays) {
            for (ServerSocket relay : relays.values()) {
                try { relay.close(); } catch (IOException ignored) {}
            }
            relays.clear();
        }
        getContext().stopService(new Intent(getContext(), TransferService.class));
        io.shutdownNow();
    }
}

