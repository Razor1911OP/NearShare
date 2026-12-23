package com.nearshare.mobile;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name="NearShareInbox")
public final class NearShareInbox extends Plugin {
    private final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor();
    private InboxCleanup cleanup;

    @Override public void load() {
        cleanup = new InboxCleanup(getContext().getApplicationContext());
        io.scheduleWithFixedDelay(() -> {
            try { cleanup.sweep(null, false, true); }
            catch (Exception error) { android.util.Log.w("NearShareInbox", "Partial inbox maintenance could not finish.", error); }
        }, 0, 5, TimeUnit.MINUTES);
    }

    private File resolve(File dir, String name) throws IOException {
        if(name==null || name.isEmpty() || name.contains("\\") || name.startsWith("/")) throw new IOException("Invalid file path");
        dir=dir.getCanonicalFile();
        File target = new File(dir,name).getCanonicalFile();
        if (!target.getPath().startsWith(dir.getCanonicalPath()+"/") || !target.equals(new File(dir,name)))
            throw new IOException("Invalid inbox path");
        return target;
    }
    private String hex(byte[] digest) {
        StringBuilder result = new StringBuilder();
        for(byte b:digest) result.append(String.format(Locale.ROOT,"%02x",b));
        return result.toString();
    }
    private String digest(File target) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try(InputStream input=new FileInputStream(target)){
            byte[] buffer=new byte[262144];
            int n;
            while((n=input.read(buffer))!=-1)sha.update(buffer,0,n);
        }
        return hex(sha.digest());
    }
    private void list(JSArray rows, File dir, String id, String prefix){
        File[] entries=dir.listFiles();
        if(entries==null)return;
        for(File f:entries){
            if(f.isDirectory())list(rows,f,id,prefix+f.getName()+"/");
            else if(f.isFile()){
                JSObject row=new JSObject();
                row.put("uploadId",id);
                row.put("relativePath",prefix+f.getName());
                row.put("bytes",f.length());
                row.put("receivedAt",f.lastModified());
                rows.put(row);
            }
        }
    }
    private JSObject runAction(PluginCall call) throws Exception{
        JSObject result=new JSObject();
        File root=new File(getContext().getFilesDir(),"inbox");
        String op=call.getString("op","");
        if (op.equals("cleanup")) return cleanup.sweep(call.getData().optJSONObject("rules"),
            call.getData().optBoolean("confirmed", false), false);
        if(op.equals("list")){
            JSArray rows=new JSArray();
            File[] dirs=root.listFiles();
            if(dirs!=null)for(File dir:dirs)if(dir.isDirectory())list(rows,dir,dir.getName(),"");
            result.put("files",rows);
            return result;
        }
        String id=UUID.fromString(call.getString("uploadId","")).toString();
        String name=call.getString("relativePath","");
        File dir=new File(root,id);
        File staging=new File(getContext().getFilesDir(),"incoming/"+id);
        NearShareInboxStorage storage = (NearShareInboxStorage) getBridge().getPlugin("NearShareInboxStorage").getInstance();
        if (op.equals("end-receive")) {
            storage.end(id);
            return result;
        }
        if (op.equals("prepare-receive")) {
            org.json.JSONArray files = call.getData().optJSONArray("files");
            if (files == null || files.length() < 1 || files.length() > 10000) throw new IOException("Invalid incoming files");
            Map<String, Long> sizes = new LinkedHashMap<>();
            long remaining = 0;
            for (int i = 0; i < files.length(); i++) {
                var file = files.getJSONObject(i);
                String relativePath = file.getString("relativePath");
                File destination = resolve(dir, relativePath);
                long bytes = file.getLong("bytes");
                if (bytes < 0 || sizes.putIfAbsent(relativePath, bytes) != null) throw new IOException("Invalid incoming file list");
                long saved = destination.isFile() ? destination.length() : partPath(staging, relativePath).length();
                remaining = Math.addExact(remaining, Math.max(0, bytes - saved));
            }
            storage.begin(id, sizes, remaining, staging.isDirectory() || dir.isDirectory());
            return result;
        }
        File target=resolve(dir,name);
        File part=partPath(staging,name);
        long size=call.getData().optLong("size",-1L);
        String sha=call.getString("sha256","");
        switch(op){
            case "begin":
                if(size<0)throw new IOException("Invalid size");
                if(target.exists()){
                    if(target.length()!=size || sha.isEmpty() || !digest(target).equals(sha))throw new IOException("File name already in use");
                    storage.publish(id,name,target,sha);
                    result.put("done",true);
                    break;
                }
                staging.mkdirs();
                if(!part.exists())part.createNewFile();
                InboxCleanup.mark(staging, id);
                if(size-part.length()>root.getParentFile().getUsableSpace())throw new IOException("Free storage space and try again.");
                result.put("offset",part.length());
                break;
            case "write":
                long offset=call.getData().optLong("offset",-1L);
                byte[] data=Base64.decode(call.getString("base64",""),Base64.NO_WRAP);
                if(!part.isFile()||part.length()!=offset||data.length>1048576||offset+data.length>size)
                    throw new IOException("Invalid Direct range");
                try(OutputStream output=new FileOutputStream(part,true)){output.write(data);}
                break;
            case "finish":
                if (!part.isFile() || part.length() != size) throw new IOException("Incoming file is incomplete. Reconnect to resume.");
                if (!digest(part).equals(sha)) {
                    part.delete();
                    throw new IOException("Checksum mismatch. Save a verified copy from the host.");
                }
                target.getParentFile().mkdirs();
                if(target.exists()||!part.renameTo(target))throw new IOException("Cannot save incoming file");
                storage.publish(id,name,target,sha);
                break;
            case "thumbnail":
                BitmapFactory.Options opt=new BitmapFactory.Options();
                opt.inJustDecodeBounds=true;
                BitmapFactory.decodeFile(target.getPath(),opt);
                if(opt.outWidth<1||opt.outHeight<1)break;
                opt.inJustDecodeBounds=false;
                opt.inSampleSize=1;
                while(Math.max(opt.outWidth,opt.outHeight)/opt.inSampleSize>200)opt.inSampleSize*=2;
                Bitmap bitmap=BitmapFactory.decodeFile(target.getPath(),opt);
                if(bitmap!=null){
                    ByteArrayOutputStream out=new ByteArrayOutputStream();
                    bitmap.compress(Bitmap.CompressFormat.JPEG,80,out);
                    bitmap.recycle();
                    result.put("image","data:image/jpeg;base64,"+Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP));
                }
                break;
            case "open":
                if(!target.isFile())throw new IOException("File no longer available");
                Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",target);
                String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
                String type=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                Intent view=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,type==null?"*/*":type)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(view,"Open with"));
                break;
            case "move":
                File moved=resolve(dir,call.getString("next",""));
                moved.getParentFile().mkdirs();
                if(!target.isFile()||moved.exists()||!target.renameTo(moved))throw new IOException("Cannot move file");
                break;
            case "trash":
                if(!target.isFile()||!target.delete())throw new IOException("Cannot delete file");
                break;
            default:throw new IOException("Unknown inbox operation");
        }
        return result;
    }
    private File partPath(File staging, String name) throws Exception {
        return new File(staging,hex(MessageDigest.getInstance("SHA-256").digest(name.getBytes(StandardCharsets.UTF_8))));
    }
    @PluginMethod public void action(PluginCall call){
        io.execute(()->{
            try {call.resolve(runAction(call));}
            catch(Exception e){call.reject(e.getMessage(),e);}
        });
    }
    @Override protected void handleOnDestroy(){io.shutdown();}
}
