package ch.duartesantos.opennutrition;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.Logger;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The Cloudflare Access service token of one server. The secret is encrypted with a key that stays in
 * the Android Keystore, so a copy of the app's preferences (a phone backup) does not hold it. It is
 * kept with the origin it was entered for and is never handed out for another one.
 */
final class AccessToken {

    private static final String ORIGIN = "accessOrigin";
    private static final String ID = "accessId";
    private static final String SECRET = "accessSecret";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "openNutrition.access";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    final String id;
    final String secret;

    private AccessToken(String id, String secret) {
        this.id = id;
        this.secret = secret;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(OnServerPlugin.PREFS, Context.MODE_PRIVATE);
    }

    /** The token saved for this origin, or null (none, another server's, or its key is gone). */
    static AccessToken of(Context context, String origin) {
        SharedPreferences p = prefs(context);
        String id = p.getString(ID, null);
        String sealed = p.getString(SECRET, null);
        if (origin == null || id == null || sealed == null || !origin.equals(p.getString(ORIGIN, null))) return null;
        try {
            byte[] data = Base64.decode(sealed, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, data, 0, IV_BYTES));
            return new AccessToken(id, new String(cipher.doFinal(data, IV_BYTES, data.length - IV_BYTES), StandardCharsets.UTF_8));
        } catch (Exception e) {
            // restored on another phone, for one: the token has to be entered again
            Logger.warn("AccessToken", "The saved Access token cannot be read on this phone");
            return null;
        }
    }

    static void save(Context context, String origin, String id, String secret) throws Exception {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] text = cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8));
        byte[] data = new byte[iv.length + text.length];
        System.arraycopy(iv, 0, data, 0, iv.length);
        System.arraycopy(text, 0, data, iv.length, text.length);
        prefs(context).edit().putString(ORIGIN, origin).putString(ID, id).putString(SECRET, Base64.encodeToString(data, Base64.NO_WRAP)).apply();
    }

    static void clear(Context context) {
        prefs(context).edit().remove(ORIGIN).remove(ID).remove(SECRET).apply();
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        KeyStore.Entry entry = store.getEntry(ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}
