package ch.duartesantos.opennutrition;

import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * openGym and openNutrition on one phone, no server (src/lib/client/sisterLink.ts).
 *   status()        { supported, installed, trusted, sharing }
 *   publish({json}) this app's file, for the sister app (SisterLinkProvider)
 *   read()          { json, from } the sister app's file, or json null
 *   clear()         this app's file goes (the link is off)
 */
@CapacitorPlugin(name = "SisterLink")
public class SisterLinkPlugin extends Plugin {
    static final int MAX_BYTES = 2 * 1024 * 1024;

    private String installedSister(PackageManager pm) {
        for (String p : LinkTrust.SISTER_PACKAGES) {
            try {
                pm.getPackageInfo(p, 0);
                return p;
            } catch (PackageManager.NameNotFoundException ignored) {}
        }
        return null;
    }

    @PluginMethod
    public void status(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        String sister = installedSister(pm);
        JSObject r = new JSObject();
        r.put("supported", true);
        r.put("installed", sister != null);
        r.put("trusted", sister != null && LinkTrust.trusted(pm, sister));
        r.put("sharing", SisterLinkProvider.file(getContext()).isFile());
        call.resolve(r);
    }

    @PluginMethod
    public void publish(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.length() > MAX_BYTES) {
            call.reject("no file or too large", "invalid");
            return;
        }
        try {
            File out = SisterLinkProvider.file(getContext());
            File dir = out.getParentFile();
            if (!dir.exists() && !dir.mkdirs()) throw new java.io.IOException("no folder");
            File tmp = new File(dir, "out.json.tmp");
            try (FileOutputStream fo = new FileOutputStream(tmp)) {
                fo.write(json.getBytes(StandardCharsets.UTF_8));
                fo.getFD().sync();
            }
            // whole files only: the sister app never reads half of one
            if (!tmp.renameTo(out)) throw new java.io.IOException("rename failed");
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject(e.getMessage(), "io");
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        for (String pkg : LinkTrust.SISTER_PACKAGES) {
            String auth = pkg + ".link";
            ProviderInfo pi = pm.resolveContentProvider(auth, 0);
            if (pi == null) continue;
            // the provider must belong to the real sister app (not an app that took the name while it was missing)
            if (!pkg.equals(pi.packageName) || !LinkTrust.trusted(pm, pi.packageName)) continue;
            try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse("content://" + auth + "/summary"))) {
                if (in == null) continue;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[16384];
                int n;
                while ((n = in.read(b)) > 0) {
                    buf.write(b, 0, n);
                    if (buf.size() > MAX_BYTES) throw new java.io.IOException("too large");
                }
                call.resolve(new JSObject().put("json", buf.toString("UTF-8")).put("from", pkg));
                return;
            } catch (java.io.FileNotFoundException e) {
                // the sister app has the link off
            } catch (Exception e) {
                call.reject(e.getMessage(), "io");
                return;
            }
        }
        call.resolve(new JSObject().put("json", JSObject.NULL));
    }

    @PluginMethod
    public void clear(PluginCall call) {
        File f = SisterLinkProvider.file(getContext());
        if (f.exists() && !f.delete()) {
            call.reject("could not delete", "io");
            return;
        }
        call.resolve(new JSObject().put("ok", true));
    }
}
