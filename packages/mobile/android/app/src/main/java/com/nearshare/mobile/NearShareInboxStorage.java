package com.nearshare.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NearShareInboxStorage")
public final class NearShareInboxStorage extends Plugin {
    private static final String PRIVATE = "private";
    private static final String DOWNLOADS = "downloads";
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final int WRITE = Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Set<String> incoming = new HashSet<>();
    private SharedPreferences preferences;
    private boolean choosing;

    @Override public void load() {
        preferences = getContext().getSharedPreferences("nearshare-inbox-storage", Context.MODE_PRIVATE);
        if (!preferences.contains("location")) {
            boolean fresh = false;
            try {
                var installed = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                fresh = installed.firstInstallTime == installed.lastUpdateTime;
            } catch (Exception ignored) {}
            preferences.edit().putString("location", fresh && Build.VERSION.SDK_INT >= 29 ? DOWNLOADS : PRIVATE).apply();
        }
    }

    private ContentResolver resolver() { return getContext().getContentResolver(); }
    private String location() { return preferences.getString("location", PRIVATE); }

    synchronized void begin(String id, long incomingBytes, boolean legacy) throws IOException {
        if (choosing) throw new IOException("Finish choosing the inbox folder, then try the transfer again.");
        if (incoming.contains(id)) throw new IOException("This transfer is already using the inbox.");
        String key = "transfer:" + id;
        String target = preferences.getString(key, legacy ? PRIVATE : location());
        if (!PRIVATE.equals(target)) {
            if (!DOWNLOADS.equals(target) && !writable(Uri.parse(target))) {
                throw new IOException("The selected inbox folder is unavailable. Reconnect its volume or choose it again in Storage.");
            }
            StatFs space = volumeSpace(target);
            if (space != null && incomingBytes > space.getAvailableBytes()) {
                throw new IOException("There is not enough free space in the selected folder.");
            }
        }
        if (!preferences.edit().putString(key, target).commit()) throw new IOException("Could not record the selected inbox folder.");
        incoming.add(id);
    }

    synchronized void end(String id) { incoming.remove(id); }

    private boolean writable(Uri tree) {
        return resolver().getPersistedUriPermissions().stream().anyMatch(
            (grant) -> grant.getUri().equals(tree) && grant.isReadPermission() && grant.isWritePermission()
        );
    }

    private StatFs volumeSpace(String target) {
        try {
            if (PRIVATE.equals(target)) return new StatFs(getContext().getFilesDir().getPath());
            if (DOWNLOADS.equals(target)) return new StatFs(Environment.getExternalStorageDirectory().getPath());
            Uri tree = Uri.parse(target);
            if (Build.VERSION.SDK_INT >= 30 && "com.android.externalstorage.documents".equals(tree.getAuthority())) {
                String id = DocumentsContract.getTreeDocumentId(tree).split(":", 2)[0];
                StorageManager volumes = getContext().getSystemService(StorageManager.class);
                for (StorageVolume volume : volumes.getStorageVolumes()) {
                    File directory = volume.getDirectory();
                    if (directory != null && (id.equalsIgnoreCase(volume.getUuid()) || (id.equals("primary") && volume.isPrimary()))) {
                        return new StatFs(directory.getPath());
                    }
                }
            }
        } catch (RuntimeException ignored) {}
        return null;
    }

    private Uri treeRoot(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    private String label(Uri document) throws IOException {
        try (Cursor cursor = resolver().query(document, new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        }
        throw new IOException("That folder is unavailable.");
    }

    private Uri childFolder(Uri tree, Uri parent, String name) throws IOException {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(parent));
        try (Cursor cursor = resolver().query(children, new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        }, null, null, null)) {
            if (cursor != null) while (cursor.moveToNext()) {
                if (name.equals(cursor.getString(1)) && DocumentsContract.Document.MIME_TYPE_DIR.equals(cursor.getString(2))) {
                    return DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
                }
            }
        }
        Uri created = DocumentsContract.createDocument(resolver(), parent, DocumentsContract.Document.MIME_TYPE_DIR, name);
        if (created == null) throw new IOException("Could not create a folder for the transfer.");
        return created;
    }

    void publish(String id, String path, File source, String sha) throws Exception {
        String target = preferences.getString("transfer:" + id, PRIVATE);
        if (PRIVATE.equals(target)) return;
        String index = "file:" + id + ":" + path;
        String existing = preferences.getString(index, "");
        if (!existing.isEmpty()) {
            try (var descriptor = resolver().openFileDescriptor(Uri.parse(existing), "r")) {
                if (descriptor != null) return;
            } catch (IOException | SecurityException ignored) {}
        }
        String[] segments = path.split("/");
        String name = segments[segments.length - 1];
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime == null) mime = "application/octet-stream";
        boolean media = DOWNLOADS.equals(target) && Build.VERSION.SDK_INT >= 29;
        Uri document;
        if (media) {
            ContentValues entry = new ContentValues();
            entry.put(MediaStore.Downloads.DISPLAY_NAME, name);
            entry.put(MediaStore.Downloads.MIME_TYPE, mime);
            String nested = path.contains("/") ? "/" + path.substring(0, path.lastIndexOf('/')) : "";
            entry.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/NearShare" + nested);
            entry.put(MediaStore.Downloads.IS_PENDING, 1);
            document = resolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, entry);
        } else {
            Uri tree = Uri.parse(target);
            if (!writable(tree)) throw new IOException("Folder permission was removed. Your verified copy is still in the app inbox.");
            Uri parent = treeRoot(tree);
            for (int part = 0; part < segments.length - 1; part++) parent = childFolder(tree, parent, segments[part]);
            document = DocumentsContract.createDocument(resolver(), parent, mime, name);
        }
        if (document == null) throw new IOException("Could not create the file at the selected location. Your verified copy is in the app inbox.");
        try {
            try (InputStream input = new FileInputStream(source); OutputStream output = resolver().openOutputStream(document, "w")) {
                if (output == null) throw new IOException("Could not open the destination file.");
                byte[] buffer = new byte[262144];
                int read;
                while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            }
            try (InputStream input = resolver().openInputStream(document)) {
                if (input == null) throw new IOException("Could not verify the destination file.");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[262144];
                int read;
                while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
                StringBuilder sum = new StringBuilder();
                for (byte value : digest.digest()) sum.append(String.format(Locale.ROOT, "%02x", value));
                if (!sha.contentEquals(sum)) throw new IOException("The destination copy did not match SHA-256.");
            }
            if (media) {
                ContentValues published = new ContentValues();
                published.put(MediaStore.Downloads.IS_PENDING, 0);
                if (resolver().update(document, published, null, null) != 1) throw new IOException("Could not publish the verified download.");
            }
            if (!preferences.edit().putString(index, document.toString()).commit()) throw new IOException("Could not record the published copy.");
        } catch (Exception error) {
            // The provider URI belongs to the new copy this call created. Keep the verified inbox source.
            try { resolver().delete(document, null, null); } catch (RuntimeException ignored) {}
            throw new IOException("Could not save a verified copy in the selected folder. The file is still in the app inbox.", error);
        }
    }

    private JSObject status() {
        JSObject result = new JSObject();
        String target = location();
        boolean internal = PRIVATE.equals(target);
        boolean downloads = DOWNLOADS.equals(target);
        String path = internal ? "NearShare app storage" : downloads ? "Downloads/NearShare" : "Selected Android folder";
        JSArray warnings = new JSArray();
        if (internal) warnings.put("Files in the app inbox are deleted when NearShare is uninstalled.");
        else {
            warnings.put("NearShare verifies files in app storage before saving a copy to this location.");
            if (!downloads) {
                try { path = label(treeRoot(Uri.parse(target))); }
                catch (Exception error) { warnings.put("Reconnect the volume, choose the folder again, or reset to Downloads."); }
            }
        }
        StatFs space = volumeSpace(target);
        if (space != null) { result.put("free", space.getAvailableBytes()); result.put("total", space.getTotalBytes()); }
        else warnings.put("Android does not report free space for this folder provider.");
        result.put("label", "Received files");
        result.put("path", path);
        result.put("warnings", warnings);
        result.put("canChange", true);
        result.put("canOpen", downloads);
        result.put("canAsk", false);
        synchronized(this) { result.put("busy", choosing || !incoming.isEmpty()); }
        return result;
    }

    @PluginMethod public void configure(PluginCall call) {
        String operation = call.getString("operation", "");
        if ("change".equals(operation)) {
            synchronized(this) {
                if (!incoming.isEmpty() || choosing) { call.reject("Wait for active transfers to finish before changing storage."); return; }
                choosing = true;
            }
            startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .addFlags(READ | WRITE | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION),
                "folderChosen");
            return;
        }
        io.execute(() -> {
            try {
                switch (operation) {
                    case "status": break;
                    case "reset":
                        synchronized(this) {
                            if (choosing || !incoming.isEmpty()) throw new IOException("Wait for active transfers to finish before changing storage.");
                            if (!preferences.edit().putString("location", Build.VERSION.SDK_INT >= 29 ? DOWNLOADS : PRIVATE).commit()) {
                                throw new IOException("Could not save the inbox location.");
                            }
                        }
                        break;
                    case "open":
                        if (!DOWNLOADS.equals(location())) throw new IOException("Open files from the NearShare inbox.");
                        getActivity().startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
                        break;
                    default: throw new IOException("Storage action unavailable.");
                }
                call.resolve(status());
            } catch (Exception error) { call.reject(error.getMessage(), error); }
        });
    }

    @ActivityCallback private void folderChosen(PluginCall call, ActivityResult result) {
        if (call == null) { synchronized(this) { choosing = false; } return; }
        io.execute(() -> {
            try {
                Intent data = result.getData();
                if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getData() != null) {
                    Uri tree = data.getData();
                    int flags = data.getFlags() & (READ | WRITE);
                    if (flags != (READ | WRITE)) throw new IOException("Choose a folder NearShare can read and write.");
                    boolean hasAccess = writable(tree);
                    resolver().takePersistableUriPermission(tree, flags);
                    try {
                        Uri probe = DocumentsContract.createDocument(resolver(), treeRoot(tree), "text/plain", ".nearshare-write-test-" + UUID.randomUUID());
                        if (probe == null) throw new IOException("Could not create a test file in that folder.");
                        try (OutputStream output = resolver().openOutputStream(probe, "w")) {
                            if (output == null) throw new IOException("Could not write to that folder.");
                            output.write("NearShare".getBytes(StandardCharsets.UTF_8));
                        } finally {
                            if (!DocumentsContract.deleteDocument(resolver(), probe)) throw new IOException("Could not remove the test file.");
                        }
                        StatFs space = volumeSpace(tree.toString());
                        if (space != null && space.getAvailableBytes() < 1048576) throw new IOException("Free some space on that volume or choose another folder.");
                        if (!preferences.edit().putString("location", tree.toString()).commit()) throw new IOException("Could not save the inbox location.");
                    } catch (Exception error) {
                        if (!hasAccess) resolver().releasePersistableUriPermission(tree, flags);
                        throw error;
                    }
                }
                synchronized(this) { choosing = false; }
                call.resolve(status());
            } catch (Exception error) {
                synchronized(this) { choosing = false; }
                call.reject(error.getMessage(), error);
            }
        });
    }
}
