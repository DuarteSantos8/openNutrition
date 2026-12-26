package ch.duartesantos.opennutrition;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.SystemClock;
import android.webkit.CookieManager;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Which openNutrition server this phone talks to (the iPhone app's OnServerPlugin.swift, same
 * methods and answers). The shell (mobile/shell) asks for it on the first start, checks it answers
 * like an openNutrition server (/api/v1/health), and saves it here, in the app's preferences,
 * before it navigates there.
 *
 * It is also the web view's gatekeeper: Capacitor asks every plugin about a navigation before its
 * own rules (shouldOverrideLoad), and this one lets the saved server's origin load inside the app.
 * Any other web address the page opens at the top level goes to the browser, as Capacitor does by
 * default, so no other site ever runs with the native plugins in reach.
 *
 * A server behind Cloudflare Access: with a service token saved for it (AccessToken), the app signs in
 * itself (AccessSession), before the shell opens the server, again when the app comes back after a
 * while, and whenever Access sends a page to its sign-in because the session ran out.
 */
@CapacitorPlugin(name = "OnServer")
public class OnServerPlugin extends Plugin {

    static final String PREFS = "openNutrition";
    static final String KEY = "serverURL";
    /** Saved instead of an address: no server at all, the app's own database on this phone. */
    static final String LOCAL = "local";

    /**
     * An Access session lasts from 15 minutes up. Coming back to the app after this long renews it, and
     * one that Access refuses sooner than this does not work at all: to the picker, not round in circles.
     */
    private static final long RENEW_AFTER_MS = 10 * 60 * 1000;

    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private volatile long renewedAt;
    private boolean renewing;

    /** "Use on this phone only" was chosen (and this build carries the on-phone app). */
    static boolean isLocal(Context context) {
        return LOCAL.equals(prefs(context).getString(KEY, null));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The saved server as an origin (scheme, host, port; never a path), or null. */
    static String savedOrigin(Context context) {
        String saved = prefs(context).getString(KEY, null);
        return saved == null || LOCAL.equals(saved) ? null : originOf(Uri.parse(saved));
    }

    /** "https://food.example.org", "http://192.168.1.20:3000"; null when it is not a web address. */
    static String originOf(Uri url) {
        String scheme = url.getScheme() == null ? null : url.getScheme().toLowerCase(Locale.ROOT);
        String host = url.getHost() == null ? null : url.getHost().toLowerCase(Locale.ROOT);
        if (host == null || host.isEmpty() || !("https".equals(scheme) || "http".equals(scheme))) return null;
        int port = url.getPort();
        // the default port is no port: https://host:443 and https://host are the same server
        boolean standard = port == -1 || ("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80);
        // Uri.getHost() gives an IPv6 address without its brackets
        String authority = host.indexOf(':') >= 0 && !host.startsWith("[") ? "[" + host + "]" : host;
        return scheme + "://" + authority + (standard ? "" : ":" + port);
    }

    private static final Pattern IPV4 = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
    private static final Pattern PRIVATE_V4 = Pattern.compile(
        "^(127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|169\\.254\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.).*"
    );
    private static final Pattern LOCAL_V6 = Pattern.compile("^(::1$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:).*");

    /**
     * A host on the person's own network, the only kind that may be plain http:// (the same rule as
     * isLocalHost in mobile/shell/server.ts): localhost, a name without a dot, *.local, a private
     * IPv4 address (Tailscale's range included), or an IPv6 loopback, unique-local or link-local one.
     */
    static boolean isLocalHost(String host) {
        String h = host.toLowerCase(Locale.ROOT).replaceAll("^\\[|\\]$", "");
        if (h.equals("localhost") || h.endsWith(".local") || h.endsWith(".localhost")) return true;
        if (IPV4.matcher(h).matches()) return PRIVATE_V4.matcher(h).matches();
        if (h.indexOf(':') >= 0) return LOCAL_V6.matcher(h).matches();
        return h.indexOf('.') < 0;
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject result = new JSObject();
        result.put("shell", bridge.getLocalUrl());
        String saved = savedOrigin(getContext());
        if (saved != null) result.put("url", saved);
        // the token's id only: the secret never goes back to a page
        AccessToken token = AccessToken.of(getContext(), saved);
        if (token != null) result.put("accessId", token.id);
        result.put("local", isLocal(getContext()));
        result.put("canLocal", OnWebViewClient.hasLocalApp(getContext()));
        String version = "";
        String build = "";
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            version = info.versionName == null ? "" : info.versionName;
            build = String.valueOf(PackageInfoCompat.getLongVersionCode(info));
        } catch (Exception e) {
            // our own package is always there; the version stays empty if not
        }
        result.put("version", version);
        result.put("build", build);
        result.put("platform", "android");
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String s = call.getString("url");
        if (LOCAL.equals(s)) {
            if (!OnWebViewClient.hasLocalApp(getContext())) {
                call.reject("this build has no on-phone app", "unavailable");
                return;
            }
            prefs(getContext()).edit().putString(KEY, LOCAL).apply();
            AccessToken.clear(getContext());
            // no server, so no other origin gets the bridge
            allow(null, call);
            return;
        }
        Uri url = s == null ? null : Uri.parse(s);
        String origin = url == null ? null : originOf(url);
        if (origin == null) {
            call.reject("not a server address", "invalid");
            return;
        }
        if (origin.startsWith("http://") && !isLocalHost(url.getHost())) {
            call.reject("plain http only on the home network", "insecure");
            return;
        }
        // the token belongs to the address it came with: a server saved without one has none
        String id = text(call, "accessId");
        String secret = text(call, "accessSecret");
        if (id != null && secret != null) {
            if (!origin.startsWith("https://")) {
                call.reject("an Access token needs https", "insecure");
                return;
            }
            try {
                AccessToken.save(getContext(), origin, id, secret);
            } catch (Exception e) {
                call.reject("the token could not be stored", "storage", e);
                return;
            }
        } else {
            AccessToken.clear(getContext());
        }
        prefs(getContext()).edit().putString(KEY, origin).apply();
        // the bridge for that server must be in place before the shell navigates there
        allow(origin, call);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs(getContext()).edit().remove(KEY).apply();
        AccessToken.clear(getContext());
        allow(null, call);
    }

    private void allow(String origin, PluginCall call) {
        getActivity().runOnUiThread(() -> {
            RemoteBridge remote = getActivity() instanceof MainActivity ? ((MainActivity) getActivity()).remoteBridge() : null;
            if (remote != null) remote.allow(origin);
            call.resolve();
        });
    }

    private static String text(PluginCall call, String key) {
        String s = call.getString(key);
        return s == null || s.trim().isEmpty() ? null : s.trim();
    }

    /**
     * Signs in to the Access in front of `url`, with the token given (the picker trying one out) or the
     * one saved for that address. Answers what the server's health check said (its manifest, with
     * `manifest`), and whether Access gave a session.
     */
    @PluginMethod
    public void accessSignIn(PluginCall call) {
        String s = call.getString("url");
        String origin = s == null ? null : originOf(Uri.parse(s));
        String id = text(call, "accessId");
        String secret = text(call, "accessSecret");
        if (id == null || secret == null) {
            AccessToken token = AccessToken.of(getContext(), origin);
            id = token == null ? null : token.id;
            secret = token == null ? null : token.secret;
        }
        if (origin == null || id == null) {
            call.reject("no token for this address", "invalid");
            return;
        }
        String path = Boolean.TRUE.equals(call.getBoolean("manifest")) ? AccessSession.MANIFEST : AccessSession.HEALTH;
        signIn(origin, path, id, secret, (result) -> {
            if (result == null) {
                call.reject("no answer", "unreachable");
                return;
            }
            JSObject answer = new JSObject();
            answer.put("status", result.status);
            answer.put("data", result.body);
            answer.put("signedIn", !result.cookies.isEmpty());
            call.resolve(answer);
        });
    }

    private interface SignedIn {
        /** On the main thread; null when nothing answered. */
        void done(AccessSession.Result result);
    }

    private void signIn(String origin, String path, String id, String secret, SignedIn then) {
        network.execute(() -> {
            AccessSession.Result result = null;
            try {
                result = AccessSession.open(origin, path, id, secret);
            } catch (Exception e) {
                // no connection, or an id or secret that is no header value
            }
            final AccessSession.Result answer = result;
            getBridge().executeOnMainThread(() -> {
                if (answer != null && !answer.cookies.isEmpty()) {
                    CookieManager jar = CookieManager.getInstance();
                    for (String cookie : answer.cookies) jar.setCookie(origin, cookie);
                    jar.flush();
                    renewedAt = SystemClock.elapsedRealtime();
                }
                then.done(answer);
            });
        });
    }

    /** The app came back to the front: the session may have run out in the meantime. */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (renewedAt == 0 || SystemClock.elapsedRealtime() - renewedAt < RENEW_AFTER_MS) return;
        String origin = savedOrigin(getContext());
        AccessToken token = AccessToken.of(getContext(), origin);
        if (token != null) signIn(origin, AccessSession.HEALTH, token.id, token.secret, (result) -> {});
    }

    @Override
    protected void handleOnDestroy() {
        network.shutdown();
        super.handleOnDestroy();
    }

    /** Access wants a sign-in for the saved server: do it with the token and open the server again. */
    private void renewAndReload(String origin, AccessToken token) {
        if (renewing) return;
        // elapsedRealtime can be small right after a restart of the phone: 0 means "not yet"
        boolean loop = renewedAt != 0 && SystemClock.elapsedRealtime() - renewedAt < RENEW_AFTER_MS;
        String picker = bridge.getLocalUrl() + "/?change=1&access=1";
        if (loop) {
            bridge.getWebView().post(() -> bridge.getWebView().loadUrl(picker));
            return;
        }
        renewing = true;
        signIn(origin, AccessSession.HEALTH, token.id, token.secret, (result) -> {
            renewing = false;
            boolean refused = result != null && result.cookies.isEmpty();
            // no answer at all: the server's address then brings up the offline screen
            bridge.getWebView().loadUrl(refused ? picker : origin + "/");
        });
    }

    /** true cancels, false loads it in the app, null leaves it to Capacitor (the browser for other sites). */
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        String origin = originOf(url);
        if (origin == null) return null;
        String saved = savedOrigin(getContext());
        if (origin.equals(saved)) return Boolean.FALSE;
        if (AccessSession.isSignInHost(url.getHost())) {
            AccessToken token = AccessToken.of(getContext(), saved);
            if (token != null) {
                renewAndReload(saved, token);
                return Boolean.TRUE;
            }
        }
        return null;
    }
}
