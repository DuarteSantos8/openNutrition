package ch.duartesantos.opennutrition;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Signs in to Cloudflare Access with a service token (the iPhone app's AccessSession.swift).
 *
 * The web view cannot put the token's two headers on everything a page loads, so they are sent once,
 * with a request to /api/v1/health, and Access answers with its session cookie (CF_Authorization).
 * The plugin puts that cookie into the web view, which then loads the server like any other.
 * Plain Java on purpose, without anything of Android's.
 */
final class AccessSession {

    static final String HEALTH = "/api/v1/health";
    /** Tells an older openNutrition from another server, when its health check does not name the app. */
    static final String MANIFEST = "/manifest.webmanifest";
    private static final int TIMEOUT_MS = 8000;
    private static final int MAX_BODY = 64 * 1024;

    static final class Result {

        final int status;
        final String body;
        /** The Set-Cookie lines of Cloudflare's own cookies (CF_...), as they came. */
        final List<String> cookies;

        Result(int status, String body, List<String> cookies) {
            this.status = status;
            this.body = body;
            this.cookies = cookies;
        }
    }

    private AccessSession() {}

    /** Access's sign-in lives on the team's own host, "example.cloudflareaccess.com". */
    static boolean isSignInHost(String host) {
        return host != null && host.toLowerCase(java.util.Locale.ROOT).endsWith(".cloudflareaccess.com");
    }

    static Result open(String origin, String path, String id, String secret) throws IOException {
        // the token only ever travels encrypted
        if (!origin.startsWith("https://")) throw new IOException("https only");
        HttpURLConnection c = (HttpURLConnection) new URL(origin + path).openConnection();
        try {
            // a redirect would carry the token to wherever it points: a refusal is a redirect to the sign-in
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("CF-Access-Client-Id", id);
            c.setRequestProperty("CF-Access-Client-Secret", secret);
            int status = c.getResponseCode();
            List<String> cookies = new ArrayList<>();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if (!"Set-Cookie".equalsIgnoreCase(h.getKey())) continue;
                for (String line : h.getValue()) if (line.startsWith("CF_")) cookies.add(line);
            }
            return new Result(status, read(status >= 400 ? c.getErrorStream() : c.getInputStream()), cookies);
        } finally {
            c.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream body = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while (out.size() < MAX_BODY && (n = body.read(buffer)) > 0) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
