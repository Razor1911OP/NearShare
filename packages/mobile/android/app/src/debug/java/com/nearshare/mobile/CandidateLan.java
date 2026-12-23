package com.nearshare.mobile;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import com.nearshare.host.LanAddress;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.json.JSONObject;

final class CandidateLan {
    private static final int DEFAULT_HTTP_PORT = 8787;
    private static final int DISCOVERY_PORT = 8788;

    record Adapter(LanAddress address, InetAddress broadcast) {}

    static List<Adapter> adapters(Context context) throws IOException {
        var connectivity = context.getSystemService(ConnectivityManager.class);
        var wifi = new HashSet<String>();
        for (var network : connectivity.getAllNetworks()) {
            var capabilities = connectivity.getNetworkCapabilities(network);
            var properties = connectivity.getLinkProperties(network);
            if (capabilities != null && properties != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                wifi.add(properties.getInterfaceName());
            }
        }
        var result = new ArrayList<Adapter>();
        var interfaces = NetworkInterface.getNetworkInterfaces();
        while (interfaces.hasMoreElements()) {
            var adapter = interfaces.nextElement();
            String name = adapter.getName();
            if (!adapter.isUp() || adapter.isLoopback() ||
                (!wifi.contains(name) && !name.matches("(wlan|swlan|ap|softap|wifi)[\\w.-]*"))) continue;
            for (var address : adapter.getInterfaceAddresses()) {
                InetAddress ip = address.getAddress();
                if (ip instanceof Inet4Address && (ip.isSiteLocalAddress() || ip.isLinkLocalAddress())) {
                    result.add(new Adapter(new LanAddress(name, ip.getHostAddress()), address.getBroadcast()));
                }
            }
        }
        result.sort(java.util.Comparator.comparing((Adapter adapter) -> !wifi.contains(adapter.address().getAdapter()))
            .thenComparing(adapter -> adapter.address().getIp()));
        return result;
    }

    static int availablePort(List<LanAddress> adapters) throws IOException {
        for (int candidate = DEFAULT_HTTP_PORT; candidate < DEFAULT_HTTP_PORT + 48; candidate++) {
            var reservations = new ArrayList<ServerSocket>();
            try {
                var addresses = new ArrayList<String>();
                addresses.add("127.0.0.1");
                for (LanAddress adapter : adapters) if (!addresses.contains(adapter.getIp())) addresses.add(adapter.getIp());
                for (String address : addresses) {
                    var socket = new ServerSocket();
                    reservations.add(socket);
                    socket.setReuseAddress(true);
                    socket.bind(new InetSocketAddress(address, candidate));
                }
                return candidate;
            } catch (IOException occupied) {
                // Try another port on every selected interface.
            } finally {
                for (ServerSocket socket : reservations) socket.close();
            }
        }
        throw new IOException("No NearShare port is available on the selected network.");
    }

    static void advertise(List<Adapter> adapters, String name, int port) {
        try {
            byte[] bytes = new JSONObject().put("type", "nearshare-discover").put("name", name)
                .put("port", port).toString().getBytes(StandardCharsets.UTF_8);
            for (Adapter adapter : adapters) {
                if (adapter.broadcast() == null) continue;
                try (DatagramSocket socket = new DatagramSocket(new InetSocketAddress(adapter.address().getIp(), 0))) {
                    socket.setBroadcast(true);
                    socket.send(new DatagramPacket(bytes, bytes.length, adapter.broadcast(), DISCOVERY_PORT));
                } catch (IOException ignored) {
                    // Manual address and QR still work on networks that block broadcasts.
                }
            }
        } catch (org.json.JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
