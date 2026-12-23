package com.nearshare.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

final class InboxCleanup {
    private static final long DAY = 86_400_000;
    private static final String MARKER = ".nearshare-receive";
    private final SharedPreferences preferences;
    private final File root;

    InboxCleanup(Context context) {
        preferences = context.getSharedPreferences("nearshare-client-cleanup", Context.MODE_PRIVATE);
        root = new File(context.getFilesDir(), "incoming");
    }

    static void mark(File directory, String id) throws IOException {
        File marker = new File(directory, MARKER);
        if (marker.createNewFile()) {
            try (var out = new java.io.FileOutputStream(marker)) { out.write(id.getBytes(StandardCharsets.UTF_8)); }
        }
    }

    JSObject sweep(JSONObject change, boolean confirm, boolean automatic) throws Exception {
        boolean auto = preferences.getBoolean("auto", false);
        int abandon = preferences.getInt("abandon", 24);
        int retain = preferences.getInt("retain", 7);
        if (change != null) {
            auto = change.optBoolean("autoClean", auto);
            abandon = change.optInt("abandonHours", abandon);
            retain = change.optInt("retentionDays", retain);
            if (abandon < 1 || abandon > 168 || retain < 1 || retain > 365) throw new IOException("Enter a valid retention period.");
            if (!preferences.edit().putBoolean("auto", auto).putInt("abandon", abandon).putInt("retain", retain).commit()) {
                throw new IOException("Could not save cleanup settings.");
            }
        }
        JSObject rules = new JSObject().put("autoClean", auto).put("abandonHours", abandon).put("retentionDays", retain);
        JSArray entries = new JSArray();
        JSONArray recent = new JSONArray(preferences.getString("recent", "[]"));
        long bytesRemoved = 0;
        File[] folders = !automatic || auto ? root.listFiles() : null;
        if (folders != null) for (File directory : folders) {
            try {
                String id = UUID.fromString(directory.getName()).toString();
                if (!id.equals(directory.getName()) || !directory.isDirectory() || !directory.equals(directory.getCanonicalFile())
                    || NearShareInboxStorage.isReceiving(id)) continue;
                File mark = new File(directory, MARKER);
                if (!mark.isFile() || !mark.equals(mark.getCanonicalFile()) || mark.length() != 36) continue;
                try (var input = new java.io.BufferedReader(new java.io.FileReader(mark))) {
                    if (!id.equals(input.readLine())) continue;
                }
                File[] members = directory.listFiles();
                if (members == null) continue;
                long bytes = 0;
                long last = 0;
                boolean valid = true;
                for (File member : members) {
                    if (!member.equals(member.getCanonicalFile()) || !member.isFile() ||
                        (!member.getName().equals(MARKER) && !member.getName().matches("[a-f0-9]{64}"))) { valid = false; break; }
                    last = Math.max(last, member.lastModified());
                    if (!member.getName().equals(MARKER)) bytes += member.length();
                }
                long abandoned = last + abandon * DAY / 24;
                long expires = abandoned + retain * DAY;
                long now = System.currentTimeMillis();
                if (!valid || now < abandoned) continue;
                String name = "Received transfer " + id.substring(0, 8);
                if (now >= expires && (confirm || automatic) && NearShareInboxStorage.lockCleanup(id)) {
                    try {
                        for (File member : members) if (!member.getName().equals(MARKER) && !member.delete()) {
                            throw new IOException("Could not remove an expired partial.");
                        }
                        if (!mark.delete() || !directory.delete()) throw new IOException("Could not close an expired partial.");
                        recent.put(new JSObject().put("id", id).put("name", name).put("at", now)
                            .put("reclaimed", bytes).put("status", "Expired and removed"));
                        while (recent.length() > 24) recent.remove(0);
                        if (!preferences.edit().putString("recent", recent.toString()).commit()) throw new IOException("Could not record expired partial.");
                        bytesRemoved += bytes;
                    } finally { NearShareInboxStorage.unlockCleanup(id); }
                } else {
                    entries.put(new JSObject().put("id", id).put("name", name).put("bytes", bytes)
                        .put("expires", expires).put("eligible", now >= expires));
                }
            } catch (IllegalArgumentException invalid) {
                // Unknown directories do not belong to the transfer spool.
            }
        }
        return new JSObject().put("rules", rules).put("entries", entries).put("recent", recent).put("reclaimed", bytesRemoved);
    }
}
