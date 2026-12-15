package com.nearshare.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.system.Os;
import android.system.StructStat;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.EOFException;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "NearShareFiles")
public class ShareReceiver extends Plugin {
    private final ConcurrentHashMap<String, Source> files = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, DownloadSink> privateDownloads = new ConcurrentHashMap<>();
    private final ExecutorService io = Executors.newFixedThreadPool(4);
    private boolean closingDownloads;
    private record DownloadSink(Uri uri, OutputStream stream) {}
    private record Source(File cached, Uri document, long size, StructStat sampled) {}

    private static void verifySource(Source source, FileInputStream stream) throws Exception {
        StructStat current = Os.fstat(stream.getFD());
        StructStat original = source.sampled();
        if (stream.getChannel().size() != source.size() || current.st_dev != original.st_dev
            || current.st_ino != original.st_ino || current.st_mtime != original.st_mtime) {
            throw new EOFException("File moved or changed while sending. Select it again to retry.");
        }
    }

    @Override
    public void load() {
        receive(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        receive(intent);
    }

    private void receive(Intent intent) {
        if (intent == null) return;
        ArrayList<Uri> sources = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) sources.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> items = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (items != null) sources.addAll(items);
        }
        if (sources.isEmpty()) return;
        intent.removeExtra(Intent.EXTRA_STREAM);
        io.execute(() -> importShare(sources));
    }

    @PluginMethod
    public void discover(PluginCall call) {
        io.execute(() -> {
            try (DatagramSocket socket = new DatagramSocket(8788)) {
                JSArray hosts = new JSArray();
                HashSet<String> addresses = new HashSet<>();
                byte[] buffer = new byte[4096];
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                long deadline = android.os.SystemClock.elapsedRealtime() + 5500;
                while (android.os.SystemClock.elapsedRealtime() < deadline && addresses.size() < 32) {
                    socket.setSoTimeout((int) Math.max(1, deadline - android.os.SystemClock.elapsedRealtime()));
                    try {
                        socket.receive(packet);
                    } catch (SocketTimeoutException ignored) {
                        break;
                    }
                    try {
                        JSONObject message = new JSONObject(new String(buffer, 0, packet.getLength(), StandardCharsets.UTF_8));
                        int port = message.optInt("port");
                        if (!"nearshare-discover".equals(message.optString("type")) || port < 1 || port > 65535) continue;
                        if (packet.getAddress().isLoopbackAddress() || packet.getAddress().getAddress().length != 4) continue;
                        String url = "http://" + packet.getAddress().getHostAddress() + ":" + port;
                        if (!addresses.add(url)) continue;
                        String name = message.optString("name", "").trim();
                        JSObject host = new JSObject();
                        host.put("url", url);
                        host.put("name", name.isEmpty() ? "NearShare host" : name.substring(0, Math.min(80, name.length())));
                        hosts.put(host);
                    } catch (org.json.JSONException ignored) {
                        // Other LAN broadcasts may share this port.
                    } finally {
                        packet.setLength(buffer.length);
                    }
                }
                JSObject result = new JSObject();
                result.put("hosts", hosts);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("No host announcement received", error);
            }
        });
    }

    @PluginMethod
    public void chooseFolder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), "folderChosen");
    }

    @PluginMethod
    public void chooseFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "filesChosen");
    }

    @ActivityCallback
    private void filesChosen(PluginCall call, ActivityResult response) {
        if (call == null) return;
        Intent intent = response.getData();
        if (response.getResultCode() != Activity.RESULT_OK || intent == null) { call.resolve(); return; }
        ArrayList<Uri> picked = new ArrayList<>();
        if (intent.getClipData() != null) {
            for (int i = 0; i < intent.getClipData().getItemCount(); i++) picked.add(intent.getClipData().getItemAt(i).getUri());
        } else if (intent.getData() != null) picked.add(intent.getData());
        io.execute(() -> {
            JSArray result = new JSArray();
            try {
                for (Uri uri : picked) {
                    String name = documentName(uri);
                    result.put(stageDocument(uri, name, getContext().getContentResolver().getType(uri), name,
                        keepPermission(uri, call, intent)));
                }
                publishFiles(result);
                call.resolve();
            } catch (Exception error) {
                discard(result);
                call.reject("Could not read the selected files", error);
            }
        });
    }

    private boolean keepPermission(Uri uri, PluginCall call, Intent result) {
        if (!Boolean.TRUE.equals(call.getBoolean("remember", false)) || (result.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) return false;
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return true;
        } catch (SecurityException error) { return false; }
    }

    @ActivityCallback
    private void folderChosen(PluginCall call, ActivityResult response) {
        if (call == null) return;
        if (response.getResultCode() != Activity.RESULT_OK || response.getData() == null) {
            call.resolve();
            return;
        }
        Uri tree = response.getData().getData();
        if (tree == null) { call.reject("Folder is unavailable"); return; }
        io.execute(() -> {
            JSArray result = new JSArray();
            try {
                String root = DocumentsContract.getTreeDocumentId(tree);
                walkFolder(tree, root, "", result, keepPermission(tree, call, response.getData()));
                publishFiles(result);
                call.resolve();
            } catch (Exception error) {
                discard(result);
                call.reject("Could not read the selected folder", error);
            }
        });
    }

    private void walkFolder(Uri tree, String folder, String path, JSArray result, boolean remembered) throws Exception {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder);
        String[] columns = {"document_id", "_display_name", "mime_type"};
        try (Cursor cursor = getContext().getContentResolver().query(children, columns, null, null, null)) {
            if (cursor == null) return;
            while (cursor.moveToNext()) {
                String id = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkFolder(tree, id, path + name + "/", result, remembered);
                } else {
                    Uri uri = DocumentsContract.buildDocumentUriUsingTree(tree, id);
                    result.put(stageDocument(uri, name, mime, path + name, remembered));
                }
            }
        }
    }

    @PluginMethod
    public void reopenFiles(PluginCall call) {
        io.execute(() -> {
            JSArray staged = new JSArray();
            try {
                JSArray requested = call.getArray("files");
                if (requested == null) throw new IllegalArgumentException("No files to reopen.");
                for (int i = 0; i < requested.length(); i++) {
                    JSONObject item = requested.getJSONObject(i);
                    Uri uri = Uri.parse(item.getString("uri"));
                    if (!"content".equals(uri.getScheme()) || !DocumentsContract.isDocumentUri(getContext(), uri)) {
                        throw new IllegalArgumentException("File is no longer available.");
                    }
                    String name = documentName(uri);
                    if (!name.equals(item.getString("name"))) throw new IllegalStateException("File name changed.");
                    JSObject file = stageDocument(uri, name, getContext().getContentResolver().getType(uri), item.getString("relativePath"), true);
                    staged.put(file);
                    if (file.getLong("size") != item.getLong("bytes")) throw new IllegalStateException("File size changed.");
                }
                JSObject response = new JSObject();
                response.put("files", staged);
                call.resolve(response);
            } catch (Exception error) {
                discard(staged);
                call.reject("The original file is no longer available. Select it again.", error);
            }
        });
    }

    private String documentName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        }
        throw new IllegalStateException("The document is unavailable.");
    }

    private JSObject stageDocument(Uri uri, String name, String type, String path, boolean remembered) throws Exception {
        if (!"content".equals(uri.getScheme())) throw new IllegalArgumentException("Unsupported document source.");
        JSObject record = null;
        try (FileInputStream input = openDocument(uri)) {
            long size = input.getChannel().size();
            input.getChannel().position(0);
            String id = UUID.randomUUID().toString();
            files.put(id, new Source(null, uri, size, Os.fstat(input.getFD())));
            record = describe(id, name, type, size);
        } catch (java.io.IOException ignored) {
            // Non-seekable providers need a private temporary copy for parallel chunk reads.
        }
        if (record == null) record = cache(uri, name, type);
        record.put("relativePath", path);
        if (remembered) record.put("uri", uri.toString());
        return record;
    }

    private FileInputStream openDocument(Uri uri) throws java.io.FileNotFoundException {
        ParcelFileDescriptor descriptor = getContext().getContentResolver().openFileDescriptor(uri, "r");
        if (descriptor == null) throw new java.io.FileNotFoundException("Document is unavailable.");
        return new ParcelFileDescriptor.AutoCloseInputStream(descriptor);
    }

    private FileInputStream openSource(Source source) throws java.io.FileNotFoundException {
        return source.cached() != null ? new FileInputStream(source.cached()) : openDocument(source.document());
    }

    private void publishFiles(JSArray result) {
        JSObject event = new JSObject();
        event.put("files", result);
        notifyListeners("sharedFiles", event, true);
    }

    private JSObject cache(Uri uri, String name, String type) throws Exception {
        File staged = File.createTempFile("nearshare-", ".share", getContext().getCacheDir());
        try (InputStream input = getContext().getContentResolver().openInputStream(uri);
            FileOutputStream output = new FileOutputStream(staged)) {
            if (input == null) throw new IllegalStateException("Shared file is unavailable.");
            byte[] buffer = new byte[1024 * 1024];
            for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
        } catch (Exception error) {
            staged.delete();
            throw error;
        }
        String id = staged.getName();
        try (FileInputStream snapshot = new FileInputStream(staged)) {
            files.put(id, new Source(staged, null, staged.length(), Os.fstat(snapshot.getFD())));
        } catch (Exception error) {
            staged.delete();
            throw error;
        }
        return describe(id, name, type, staged.length());
    }

    private JSObject describe(String id, String name, String type, long size) {
        JSObject record = new JSObject();
        record.put("id", id);
        record.put("name", name);
        record.put("size", size);
        record.put("type", type == null ? "" : type);
        return record;
    }

    private void importShare(ArrayList<Uri> sources) {
        JSArray result = new JSArray();
        for (Uri uri : sources) {
            if (!"content".equals(uri.getScheme())) continue;
            try {
                var resolver = getContext().getContentResolver();
                String name = "Shared file";
                try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) name = cursor.getString(0);
                }
                result.put(cache(uri, name, resolver.getType(uri)));
            } catch (Exception error) {
                JSObject failure = new JSObject();
                failure.put("message", "Could not import a shared file: " + error.getMessage());
                notifyListeners("shareError", failure, true);
            }
        }
        publishFiles(result);
    }

    @PluginMethod
    public void readChunk(PluginCall call) {
        io.execute(() -> {
            Source source = files.get(call.getString("id", ""));
            long start = (long) call.getDouble("start", -1.0).doubleValue();
            int length = call.getInt("length", -1);
            if (source == null || start < 0 || length < 0 || length > 8 * 1024 * 1024 || start > source.size() - length) {
                call.reject("Invalid file range");
                return;
            }
            try (FileInputStream reader = openSource(source)) {
                verifySource(source, reader);
                ByteBuffer data = ByteBuffer.allocate(length);
                var channel = reader.getChannel();
                while (data.hasRemaining()) {
                    if (channel.read(data, start + data.position()) < 0) throw new EOFException("File changed while sending.");
                }
                JSObject result = new JSObject();
                verifySource(source, reader);
                result.put("base64", Base64.encodeToString(data.array(), Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception error) {
                call.reject("File could not be read and may have changed. Select it again to retry.", error);
            }
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        try {
            Uri url = Uri.parse(call.getString("url", ""));
            String name = call.getString("name", "file").replace('/', '_').replace('\\', '_');
            if (!"http".equals(url.getScheme()) && !"https".equals(url.getScheme())) {
                call.reject("Invalid download URL");
                return;
            }
            DownloadManager manager = getContext().getSystemService(DownloadManager.class);
            DownloadManager.Request request = new DownloadManager.Request(url)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            // DownloadManager manages the local cache and the system notification.
            manager.enqueue(request);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not start download", error);
        }
    }

    @PluginMethod
    public void beginPrivateDownload(PluginCall call) {
        String name = call.getString("name", "file").replace('/', '_').replace('\\', '_');
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "privateDownloadChosen");
    }

    @ActivityCallback
    private void privateDownloadChosen(PluginCall call, ActivityResult response) {
        if (call == null) return;
        Uri uri = response.getData() == null ? null : response.getData().getData();
        if (response.getResultCode() != Activity.RESULT_OK || uri == null) { call.resolve(); return; }
        io.execute(() -> {
            try {
                OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "w");
                if (stream == null) throw new IllegalStateException("Download destination is unavailable.");
                String id = UUID.randomUUID().toString();
                synchronized (privateDownloads) {
                    if (closingDownloads) {
                        stream.close();
                        throw new IllegalStateException("NearShare is closing.");
                    }
                    privateDownloads.put(id, new DownloadSink(uri, stream));
                }
                JSObject result = new JSObject();
                result.put("id", id);
                call.resolve(result);
            } catch (Exception error) {
                deleteIncompleteDocument(uri);
                call.reject("Could not open the download destination", error);
            }
        });
    }

    @PluginMethod
    public void writePrivateDownload(PluginCall call) {
        DownloadSink sink = privateDownloads.get(call.getString("id", ""));
        String base64 = call.getString("base64", "");
        if (sink == null || base64.length() > 1_398_104) { call.reject("Invalid download chunk"); return; }
        io.execute(() -> {
            try {
                synchronized (sink) { sink.stream().write(Base64.decode(base64, Base64.DEFAULT)); }
                call.resolve();
            } catch (Exception error) { call.reject("Could not write the download", error); }
        });
    }

    @PluginMethod
    public void finishPrivateDownload(PluginCall call) {
        synchronized (privateDownloads) {
            DownloadSink sink = privateDownloads.remove(call.getString("id", ""));
            if (sink == null) { call.resolve(); return; }
            boolean complete = Boolean.TRUE.equals(call.getBoolean("complete", false));
            io.execute(() -> {
                try {
                    synchronized (sink) { sink.stream().close(); }
                    if (!complete) deleteIncompleteDocument(sink.uri());
                    call.resolve();
                } catch (Exception error) {
                    deleteIncompleteDocument(sink.uri());
                    call.reject("Could not finish the download", error);
                }
            });
        }
    }

    private void deleteIncompleteDocument(Uri uri) {
        try { DocumentsContract.deleteDocument(getContext().getContentResolver(), uri); }
        catch (Exception ignored) { /* The provider may forbid deleting files. */ }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (privateDownloads) {
            closingDownloads = true;
            for (String id : privateDownloads.keySet()) {
                DownloadSink sink = privateDownloads.remove(id);
                if (sink == null) continue;
                io.execute(() -> {
                    try {
                        synchronized (sink) { sink.stream().close(); }
                    } catch (Exception ignored) {
                        // Still ask the provider to discard the incomplete destination.
                    } finally {
                        deleteIncompleteDocument(sink.uri());
                    }
                });
            }
            io.shutdown();
        }
    }

    @PluginMethod
    public void release(PluginCall call) {
        releaseSource(call.getString("id", ""));
        call.resolve();
    }

    private void releaseSource(String id) {
        Source source = files.remove(id);
        if (source != null && source.cached() != null) source.cached().delete();
    }

    private void discard(JSArray entries) {
        for (int i = 0; i < entries.length(); i++) {
            try { releaseSource(entries.getJSONObject(i).getString("id")); }
            catch (org.json.JSONException ignored) {}
        }
    }

    @PluginMethod
    public void digest(PluginCall call) {
        io.execute(() -> {
            Source source = files.get(call.getString("id", ""));
            if (source == null) { call.reject("File expired"); return; }
            try (FileInputStream input = openSource(source)) {
                verifySource(source, input);
                MessageDigest hash = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[1024 * 1024];
                for (int count; (count = input.read(buffer)) != -1;) hash.update(buffer, 0, count);
                verifySource(source, input);
                StringBuilder value = new StringBuilder();
                for (byte item : hash.digest()) value.append(String.format(java.util.Locale.ROOT, "%02x", item & 255));
                JSObject result = new JSObject();
                result.put("sha256", value.toString());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("File could not be verified and may have changed. Select it again to retry.", error);
            }
        });
    }
}
