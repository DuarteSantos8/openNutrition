package ch.duartesantos.opennutrition;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Which apps may read this app's link file, and which app's file this app trusts: the sister app,
 * known by its package AND the SHA-256 of the certificate it is signed with. The two apps are signed
 * with different keys per channel (the APK on GitHub, Google Play's App Signing key, F-Droid), so a
 * signature-level permission cannot work; this allow-list holds every key of the other app.
 *
 * Keep it in step with openGym's copy (frontend/android/.../LinkTrust.java), which lists ours.
 */
public final class LinkTrust {
    private LinkTrust() {}

    /** openGym's APK, F-Droid and Offline builds are signed with its release key. */
    static final String OPENGYM_APK = "0d22a49e1f6074a9a54bde7cbf6fa8fc4d6966c0b5456940623d057dca4827f9";
    /**
     * openGym's Google Play App Signing key (Play Console, App integrity, App signing key, SHA-256).
     * Empty until it is filled in: then the Play build of openGym is simply not trusted.
     */
    static final String OPENGYM_PLAY = "";

    /** package -> allowed certificate SHA-256 (lower case hex) */
    static final Map<String, Set<String>> ALLOWED;
    static {
        Map<String, Set<String>> m = new HashMap<>();
        m.put("ch.duartesantos.opengym", keys(OPENGYM_APK, OPENGYM_PLAY));
        m.put("ch.duartesantos.opengym.offline", keys(OPENGYM_APK));
        ALLOWED = Collections.unmodifiableMap(m);
    }

    /** The sister app's packages, in the order they are tried when reading its file. */
    static final List<String> SISTER_PACKAGES = Arrays.asList("ch.duartesantos.opengym", "ch.duartesantos.opengym.offline");

    private static Set<String> keys(String... hex) {
        Set<String> s = new HashSet<>();
        for (String h : hex) if (h != null && !h.isEmpty()) s.add(h.toLowerCase(Locale.ROOT));
        return Collections.unmodifiableSet(s);
    }

    /** Pure rule, unit tested: every certificate the app is signed with must be allowed, and there must be one. */
    static boolean matches(Set<String> allowed, List<String> certs) {
        if (allowed == null || allowed.isEmpty() || certs == null || certs.isEmpty()) return false;
        for (String c : certs) if (c == null || !allowed.contains(c.toLowerCase(Locale.ROOT))) return false;
        return true;
    }

    static boolean trusted(PackageManager pm, String pkg) {
        Set<String> allowed = ALLOWED.get(pkg);
        if (allowed == null) return false;
        try {
            return matches(allowed, certsOf(pm, pkg));
        } catch (Exception e) {
            return false;
        }
    }

    /** SHA-256 of the certificates the installed package is signed with now. */
    @SuppressWarnings("deprecation")
    static List<String> certsOf(PackageManager pm, String pkg) throws Exception {
        List<String> out = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 28) {
            PackageInfo pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
            SigningInfo si = pi.signingInfo;
            if (si == null) return out;
            // with key rotation the current signer is the one that counts; with several signers, all of them
            Signature[] sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : new Signature[] { si.getApkContentsSigners()[0] };
            for (Signature s : sigs) out.add(sha256(s.toByteArray()));
        } else {
            PackageInfo pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
            if (pi.signatures == null || pi.signatures.length != 1) return out;
            out.add(sha256(pi.signatures[0].toByteArray()));
        }
        return out;
    }

    static String sha256(byte[] b) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : d) sb.append(String.format(Locale.ROOT, "%02x", x));
        return sb.toString();
    }
}
