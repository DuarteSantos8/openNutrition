package ch.duartesantos.opennutrition;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.ParcelFileDescriptor;
import java.io.File;
import java.io.FileNotFoundException;

/**
 * Hands this app's link file (files/link/out.json, written by SisterLinkPlugin.publish) to the sister
 * app on the same phone, read only, and to nobody else: the caller's package and signing certificate
 * must be on LinkTrust's allow-list. No file while the link is off.
 *   content://<applicationId>.link/summary
 */
public class SisterLinkProvider extends ContentProvider {

    static File file(android.content.Context c) {
        return new File(new File(c.getFilesDir(), "link"), "out.json");
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException("read only");
        if (!"/summary".equals(uri.getPath())) throw new FileNotFoundException();
        // openFile runs on the binder thread: the calling uid is the other app's
        int uid = Binder.getCallingUid();
        PackageManager pm = getContext().getPackageManager();
        String[] pkgs = pm.getPackagesForUid(uid);
        boolean ok = false;
        if (pkgs != null) for (String p : pkgs) if (LinkTrust.trusted(pm, p)) { ok = true; break; }
        if (!ok) throw new SecurityException("not the sister app");
        File f = file(getContext());
        if (!f.isFile()) throw new FileNotFoundException("the link is off");
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { throw new UnsupportedOperationException(); }
    @Override public String getType(Uri u) { return "application/json"; }
    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
