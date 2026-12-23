package com.nearshare.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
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
import android.system.ErrnoException;
import android.system.Os;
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
import java.util.Map;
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
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private static final Set<String> incoming = new HashSet<>();
    private SharedPreferences preferences;
    private Context app;
    private static boolean choosing;

    @Override public void load() { initialize(getContext()); }

    static NearShareInboxStorage forHost(Context context) {
        NearShareInboxStorage storage = new NearShareInboxStorage();
        storage.initialize(context);
        return storage;
    }

    private void initialize(Context context) {
        app = context.getApplicationContext();
        preferences = app.getSharedPreferences("nearshare-inbox-storage", Context.MODE_PRIVATE);
        if (!preferences.contains("location")) {
            boolean fresh = false;
            try {
                var installed = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
                fresh = installed.firstInstallTime == installed.lastUpdateTime;
            } catch (Exception ignored) {}
            preferences.edit().putString("location", fresh && Build.VERSION.SDK_INT >= 29 ? DOWNLOADS : PRIVATE).apply();
        }
    }

    private ContentResolver resolver() { return app.getContentResolver(); }
    private String location() { return preferences.getString("location", PRIVATE); }

    void begin(String id, Map<String, Long> files, long stagingBytes, boolean legacy) throws IOException {
        synchronized (NearShareInboxStorage.class) {
            prepare(id, files, stagingBytes, legacy);
        }
    }

    private void prepare(String id, Map<String, Long> files, long stagingBytes, boolean legacy) throws IOException {
        if (choosing) throw new IOException("Finish choosing the inbox folder, then try the transfer again.");
        if (incoming.contains(id)) throw new IOException("This transfer is already using the inbox.");
        String key = "transfer:" + id;
        String target = preferences.getString(key, legacy ? PRIVATE : location());
        File privateFolder = app.getFilesDir();
        long privateSpace = privateFolder.getUsableSpace();
        if (stagingBytes > privateSpace) throw new IOException("Free up space for the verified app inbox copy.");
        if (!PRIVATE.equals(target)) {
            if (!DOWNLOADS.equals(target)) {
                try { verifyTree(Uri.parse(target)); }
                catch (IOException | RuntimeException error) {
                    throw new IOException("The transfer's saved folder is unavailable. Reconnect its drive or select that folder again in Storage.", error);
                }
            }
            File volume = volumePath(target);
            StatFs space = volumeSpace(volume);
            if (space != null) {
                long exportBytes = 0;
                for (var file : files.entrySet()) {
                    if (!hasPublished(id, file.getKey(), file.getValue())) exportBytes = Math.addExact(exportBytes, file.getValue());
                }
                long free = space.getAvailableBytes();
                if (sharesPrivateVolume(volume)) {
                    free = Math.min(free, privateSpace);
                    if (stagingBytes > free || exportBytes > free - stagingBytes)
                        throw new IOException("Free up enough space for both the app inbox and the saved copy.");
                } else if (exportBytes > free) {
                    throw new IOException("There is not enough free space in the selected folder.");
                }
            }
        }
        if (!preferences.edit().putString(key, target).commit()) throw new IOException("Could not record the selected inbox folder.");
        incoming.add(id);
    }

    void end(String id) { synchronized (NearShareInboxStorage.class) { incoming.remove(id); } }

    static boolean isReceiving(String id) {
        synchronized (NearShareInboxStorage.class) { return incoming.contains(id); }
    }

    static boolean lockCleanup(String id) {
        synchronized (NearShareInboxStorage.class) { return incoming.add(id); }
    }

    static void unlockCleanup(String id) {
        synchronized (NearShareInboxStorage.class) { incoming.remove(id); }
    }

    private boolean writable(Uri tree) {
        return persistedFlags(tree) == (READ | WRITE);
    }

    private int persistedFlags(Uri tree) {
        for (var grant : resolver().getPersistedUriPermissions()) {
            if (grant.getUri().equals(tree)) {
                return (grant.isReadPermission() ? READ : 0) | (grant.isWritePermission() ? WRITE : 0);
            }
        }
        return 0;
    }

    private File volumePath(String target) {
        try {
            if (PRIVATE.equals(target)) return app.getFilesDir();
            if (DOWNLOADS.equals(target)) return Environment.getExternalStorageDirectory();
            Uri tree = Uri.parse(target);
            if ("com.android.externalstorage.documents".equals(tree.getAuthority())) {
                String id = DocumentsContract.getTreeDocumentId(tree).split(":", 2)[0];
                if ("primary".equalsIgnoreCase(id)) return Environment.getExternalStorageDirectory();
                if (Build.VERSION.SDK_INT >= 30) {
                    StorageManager volumes = app.getSystemService(StorageManager.class);
                    for (StorageVolume volume : volumes.getStorageVolumes()) {
                        if (id.equalsIgnoreCase(volume.getUuid())) return volume.getDirectory();
                    }
                }
            }
        } catch (RuntimeException ignored) {}
        return null;
    }

    private StatFs volumeSpace(File directory) {
        if (directory == null) return null;
        try { return new StatFs(directory.getPath()); }
        catch (IllegalArgumentException error) { return null; }
    }

    private boolean sharesPrivateVolume(File volume) {
        File privateFolder = app.getFilesDir();
        try {
            if (Os.stat(volume.getPath()).st_dev == Os.stat(privateFolder.getPath()).st_dev) return true;
        } catch (ErrnoException ignored) {}
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                StorageManager volumes = app.getSystemService(StorageManager.class);
                if (volumes.getUuidForPath(privateFolder).equals(volumes.getUuidForPath(volume))) return true;
            }
        } catch (RuntimeException | IOException ignored) {}
        return volume.equals(Environment.getExternalStorageDirectory()) && Environment.isExternalStorageEmulated()
            && privateFolder.getAbsolutePath().startsWith(Environment.getDataDirectory().getAbsolutePath() + File.separator);
    }

    private Uri treeRoot(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    private String verifyTree(Uri tree) throws IOException {
        if (!writable(tree)) throw new IOException("Select the folder again to restore access.");
        try (Cursor cursor = resolver().query(treeRoot(tree), new String[]{
            DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_FLAGS,
        }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()
                && DocumentsContract.Document.MIME_TYPE_DIR.equals(cursor.getString(1))
                && (cursor.getInt(2) & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) != 0) {
                return cursor.getString(0);
            }
        }
        throw new IOException("Choose a folder that NearShare can create files in.");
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

    private boolean hasPublished(String id, String path, long size) {
        String existing = preferences.getString("file:" + id + ":" + path, "");
        if (existing.isEmpty()) return false;
        try (var descriptor = resolver().openFileDescriptor(Uri.parse(existing), "r")) {
            return descriptor != null && (descriptor.getStatSize() < 0 || descriptor.getStatSize() == size);
        } catch (IOException | RuntimeException error) { return false; }
    }

    void publish(String id, String path, File source, String sha) throws Exception {
        String target = preferences.getString("transfer:" + id, PRIVATE);
        if (PRIVATE.equals(target) || hasPublished(id, path, source.length())) return;
        String index = "file:" + id + ":" + path;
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
                try { path = verifyTree(Uri.parse(target)); }
                catch (Exception error) { warnings.put("Reconnect the volume, choose the folder again, or reset to Downloads."); }
            }
        }
        StatFs space = volumeSpace(volumePath(target));
        if (space != null) { result.put("free", space.getAvailableBytes()); result.put("total", space.getTotalBytes()); }
        else warnings.put("Android does not report free space for this folder provider.");
        result.put("label", "Received files");
        result.put("path", path);
        result.put("warnings", warnings);
        result.put("canChange", true);
        result.put("canOpen", downloads);
        result.put("canAsk", false);
        synchronized (NearShareInboxStorage.class) { result.put("busy", choosing || !incoming.isEmpty()); }
        return result;
    }

    @PluginMethod public void configure(PluginCall call) {
        String operation = call.getString("operation", "");
        if ("change".equals(operation)) {
            synchronized (NearShareInboxStorage.class) {
                if (!incoming.isEmpty() || choosing) { call.reject("Wait for active transfers to finish before changing storage."); return; }
                choosing = true;
            }
            try {
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                    .addFlags(READ | WRITE | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                String target = location();
                if (Build.VERSION.SDK_INT >= 26 && !PRIVATE.equals(target) && !DOWNLOADS.equals(target)) {
                    picker.putExtra(DocumentsContract.EXTRA_INITIAL_URI, treeRoot(Uri.parse(target)));
                }
                startActivityForResult(call, picker, "folderChosen");
            } catch (RuntimeException error) {
                synchronized (NearShareInboxStorage.class) { choosing = false; }
                String message = error instanceof ActivityNotFoundException ? "The Android folder picker is unavailable." : "Could not open the Android folder picker.";
                call.reject(message, error);
            }
            return;
        }
        io.execute(() -> {
            try {
                switch (operation) {
                    case "status": break;
                    case "reset":
                        synchronized (NearShareInboxStorage.class) {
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
        if (call == null) { synchronized (NearShareInboxStorage.class) { choosing = false; } return; }
        io.execute(() -> {
            try {
                Intent data = result.getData();
                if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getData() != null) {
                    Uri tree = data.getData();
                    int flags = data.getFlags() & (READ | WRITE);
                    if (flags != (READ | WRITE)) throw new IOException("Choose a folder NearShare can read and write.");
                    int previous = persistedFlags(tree);
                    resolver().takePersistableUriPermission(tree, flags);
                    try {
                        verifyTree(tree);
                        Uri probe = DocumentsContract.createDocument(resolver(), treeRoot(tree), "text/plain", ".nearshare-write-test-" + UUID.randomUUID());
                        if (probe == null) throw new IOException("Could not create a test file in that folder.");
                        try (OutputStream output = resolver().openOutputStream(probe, "w")) {
                            if (output == null) throw new IOException("Could not write to that folder.");
                            output.write("NearShare".getBytes(StandardCharsets.UTF_8));
                        } finally {
                            if (!DocumentsContract.deleteDocument(resolver(), probe)) throw new IOException("Could not remove the test file.");
                        }
                        StatFs space = volumeSpace(volumePath(tree.toString()));
                        if (space != null && space.getAvailableBytes() < 1048576) throw new IOException("Free some space on that volume or choose another folder.");
                        if (!preferences.edit().putString("location", tree.toString()).commit()) throw new IOException("Could not save the inbox location.");
                    } catch (Exception error) {
                        int acquired = flags & ~previous;
                        if (acquired != 0) {
                            try { resolver().releasePersistableUriPermission(tree, acquired); }
                            catch (RuntimeException releaseError) { error.addSuppressed(releaseError); }
                        }
                        throw error;
                    }
                }
                synchronized (NearShareInboxStorage.class) { choosing = false; }
                call.resolve(status());
            } catch (Exception error) {
                synchronized (NearShareInboxStorage.class) { choosing = false; }
                call.reject(error.getMessage(), error);
            }
        });
    }
}
