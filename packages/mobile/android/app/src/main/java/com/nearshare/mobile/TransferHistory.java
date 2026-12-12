package com.nearshare.mobile;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "NearShareHistory")
public final class TransferHistory extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private SQLiteOpenHelper database;

    @Override
    public void load() {
        database = new SQLiteOpenHelper(getContext(), "transfer-history.sqlite", null, 1) {
            @Override
            public void onCreate(SQLiteDatabase db) {
                db.execSQL("CREATE TABLE entries (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
            }
            @Override
            public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {}
        };
    }

    @PluginMethod
    public void read(PluginCall call) {
        io.execute(() -> {
            try (Cursor cursor = database.getReadableDatabase().query("entries", new String[]{"key", "value"}, null, null, null, null, null)) {
                JSArray rows = new JSArray();
                while (cursor.moveToNext()) {
                    JSObject row = new JSObject();
                    row.put("key", cursor.getString(0));
                    row.put("value", cursor.getString(1));
                    rows.put(row);
                }
                JSObject result = new JSObject();
                result.put("rows", rows);
                call.resolve(result);
            } catch (Exception error) { call.reject("History storage is unavailable.", error); }
        });
    }

    @PluginMethod
    public void update(PluginCall call) {
        io.execute(() -> {
            try {
                JSArray puts = call.getArray("puts");
                JSArray deletes = call.getArray("deletes");
                if (puts == null || deletes == null) throw new IllegalArgumentException("Invalid history update.");
                SQLiteDatabase db = database.getWritableDatabase();
                db.beginTransaction();
                try {
                    if (Boolean.TRUE.equals(call.getBoolean("reset", false))) db.delete("entries", null, null);
                    for (int i = 0; i < deletes.length(); i++) {
                        db.delete("entries", "key = ?", new String[]{deletes.getString(i)});
                    }
                    for (int i = 0; i < puts.length(); i++) {
                        JSONObject row = puts.getJSONObject(i);
                        String key = row.getString("key");
                        String value = row.getString("value");
                        if (key.isEmpty() || key.length() > 256 || value.length() > 2_000_000) {
                            throw new IllegalArgumentException("Invalid history record.");
                        }
                        ContentValues entry = new ContentValues();
                        entry.put("key", key);
                        entry.put("value", value);
                        db.replaceOrThrow("entries", null, entry);
                    }
                    db.setTransactionSuccessful();
                } finally { db.endTransaction(); }
                call.resolve();
            } catch (Exception error) { call.reject("History storage is unavailable.", error); }
        });
    }

    @Override
    protected void handleOnDestroy() {
        io.execute(() -> database.close());
        io.shutdown();
        super.handleOnDestroy();
    }
}
