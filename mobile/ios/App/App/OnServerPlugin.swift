import Capacitor
import Foundation
import UIKit
import WebKit

/**
 * Which openNutrition server this iPhone talks to. The shell (mobile/shell) asks for it on the
 * first start, checks it answers like an openNutrition server (/api/v1/health), and saves it here,
 * in UserDefaults, before it navigates there.
 *
 * It is also the web view's gatekeeper: Capacitor asks every plugin about a navigation before its
 * own rules (shouldOverrideLoad), and this one lets the saved server's origin load inside the app.
 * Any other web address the page opens at the top level goes to Safari, as Capacitor does by
 * default, so no other site ever runs with the native plugins in reach. Local pages of the shell
 * (capacitor://localhost) are not this plugin's business.
 *
 * A server behind Cloudflare Access: with a service token saved for it (AccessToken), the app signs in
 * itself (AccessSession), before the shell opens the server, again when the app comes back after a
 * while, and whenever Access sends a page to its sign-in because the session ran out.
 */
@objc(OnServerPlugin)
public class OnServerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnServerPlugin"
    public let jsName = "OnServer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "accessSignIn", returnType: CAPPluginReturnPromise),
    ]

    static let key = "openNutrition.serverURL"
    /// Saved instead of an address: no server at all, the app's own database on this phone.
    static let local = "local"

    /// An Access session lasts from 15 minutes up. Coming back to the app after this long renews it, and
    /// one that Access refuses sooner than this does not work at all: to the picker, not round in circles.
    private static let renewAfter: TimeInterval = 10 * 60

    // main thread only
    private var renewedAt: Date?
    private var renewing = false

    override public func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(cameBack), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    /// "Use on this phone only" was chosen.
    static var isLocal: Bool {
        UserDefaults.standard.string(forKey: key) == local
    }

    /// The saved server: an origin only (scheme, host, port), never a path.
    static var saved: URL? {
        guard let s = UserDefaults.standard.string(forKey: key), s != local, let url = URL(string: s), url.host != nil else { return nil }
        return url
    }

    /**
     * A host on the person's own network, the only kind that may be plain http:// (the same rule as
     * isLocalHost in mobile/shell/server.ts and the Android app): localhost, a name without a dot,
     * *.local, a private IPv4 address (Tailscale's range included), or an IPv6 loopback,
     * unique-local or link-local one.
     */
    static func isLocalHost(_ host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("[") { h.removeFirst() }
        if h.hasSuffix("]") { h.removeLast() }
        if h == "localhost" || h.hasSuffix(".local") || h.hasSuffix(".localhost") { return true }
        if h.range(of: #"^\d{1,3}(\.\d{1,3}){3}$"#, options: .regularExpression) != nil {
            return h.range(of: #"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)"#, options: .regularExpression) != nil
        }
        if h.contains(":") {
            return h == "::1" || h.range(of: #"^(f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)"#, options: .regularExpression) != nil
        }
        return !h.contains(".")
    }

    @objc func get(_ call: CAPPluginCall) {
        var result: [String: Any] = ["shell": bridge?.config.localURL.absoluteString ?? "capacitor://localhost"]
        if let url = OnServerPlugin.saved { result["url"] = url.absoluteString }
        // the token's id only: the secret never goes back to a page
        if let token = AccessToken.of(OnServerPlugin.savedOrigin) { result["accessId"] = token.id }
        result["local"] = OnServerPlugin.isLocal
        result["canLocal"] = OnRouter.hasLocalApp
        result["platform"] = "ios"
        let info = Bundle.main.infoDictionary
        result["version"] = info?["CFBundleShortVersionString"] as? String ?? ""
        result["build"] = info?["CFBundleVersion"] as? String ?? ""
        call.resolve(result)
    }

    @objc func set(_ call: CAPPluginCall) {
        if call.getString("url") == OnServerPlugin.local {
            guard OnRouter.hasLocalApp else {
                call.reject("this build has no on-phone app", "unavailable")
                return
            }
            // no server, so no other origin is let into the app (shouldOverrideLoad)
            UserDefaults.standard.set(OnServerPlugin.local, forKey: OnServerPlugin.key)
            AccessToken.clear()
            call.resolve()
            return
        }
        guard let s = call.getString("url"), let url = URL(string: s),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", let host = url.host else {
            call.reject("not a server address", "invalid")
            return
        }
        if scheme == "http" && !OnServerPlugin.isLocalHost(host) {
            call.reject("plain http only on the home network", "insecure")
            return
        }
        // the token belongs to the address it came with: a server saved without one has none
        let origin = OnServerPlugin.origin(of: url)
        if let id = text(call, "accessId"), let secret = text(call, "accessSecret") {
            if scheme != "https" {
                call.reject("an Access token needs https", "insecure")
                return
            }
            guard AccessToken(origin: origin, id: id, secret: secret).save() else {
                call.reject("the token could not be stored", "storage")
                return
            }
        } else {
            AccessToken.clear()
        }
        UserDefaults.standard.set(origin, forKey: OnServerPlugin.key)
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: OnServerPlugin.key)
        AccessToken.clear()
        call.resolve()
    }

    private func text(_ call: CAPPluginCall, _ key: String) -> String? {
        let s = call.getString(key)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return s.isEmpty ? nil : s
    }

    /**
     * Signs in to the Access in front of `url`, with the token given (the picker trying one out) or the
     * one saved for that address. Answers what the server's health check said (its manifest, with
     * `manifest`), and whether Access gave a session.
     */
    @objc func accessSignIn(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.host != nil else {
            call.reject("not a server address", "invalid")
            return
        }
        let origin = OnServerPlugin.origin(of: url)
        var token = AccessToken.of(origin)
        if let id = text(call, "accessId"), let secret = text(call, "accessSecret") {
            token = AccessToken(origin: origin, id: id, secret: secret)
        }
        guard let use = token else {
            call.reject("no token for this address", "invalid")
            return
        }
        let path = call.getBool("manifest") == true ? AccessSession.manifest : AccessSession.health
        signIn(use, path: path) { result in
            guard let result = result else {
                call.reject("no answer", "unreachable")
                return
            }
            call.resolve(["status": result.status, "data": result.body, "signedIn": !result.cookies.isEmpty])
        }
    }

    private func signIn(_ token: AccessToken, path: String = AccessSession.health, then: @escaping (AccessSession.Result?) -> Void) {
        AccessSession.open(token, path: path) { [weak self] result in
            guard let self = self, let jar = self.bridge?.webView?.configuration.websiteDataStore.httpCookieStore,
                  let cookies = result?.cookies, !cookies.isEmpty else { return then(result) }
            self.renewedAt = Date()
            let stored = DispatchGroup()
            for cookie in cookies {
                stored.enter()
                jar.setCookie(cookie) { stored.leave() }
            }
            stored.notify(queue: .main) { then(result) }
        }
    }

    /// The app came back to the front: the session may have run out in the meantime.
    @objc private func cameBack() {
        guard let at = renewedAt, Date().timeIntervalSince(at) >= OnServerPlugin.renewAfter,
              let token = AccessToken.of(OnServerPlugin.savedOrigin) else { return }
        signIn(token) { _ in }
    }

    /// Access wants a sign-in for the saved server: do it with the token and open the server again.
    private func renewAndReload(_ token: AccessToken) {
        if renewing { return }
        let picker = URL(string: "index.html?change=1&access=1", relativeTo: bridge?.config.localURL)
        func load(_ url: URL?) {
            guard let url = url else { return }
            // not from inside the navigation decision that brought us here
            DispatchQueue.main.async { [weak self] in _ = self?.bridge?.webView?.load(URLRequest(url: url)) }
        }
        if let at = renewedAt, Date().timeIntervalSince(at) < OnServerPlugin.renewAfter { return load(picker) }
        renewing = true
        signIn(token) { [weak self] result in
            self?.renewing = false
            // no answer at all: the server's address then brings up the offline screen
            let refused = result?.cookies.isEmpty ?? false
            load(refused ? picker : URL(string: token.origin + "/"))
        }
    }

    private static var savedOrigin: String? {
        saved.map { origin(of: $0) }
    }

    static func origin(of url: URL) -> String {
        var c = URLComponents()
        c.scheme = url.scheme?.lowercased()
        c.host = url.host?.lowercased()
        // the default port is no port: https://host:443 and https://host are the same server
        if let port = url.port, !(c.scheme == "https" && port == 443), !(c.scheme == "http" && port == 80) { c.port = port }
        return c.url?.absoluteString ?? url.absoluteString
    }

    /// true cancels, false allows, nil leaves it to Capacitor (Safari for other sites).
    @objc override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https", let saved = OnServerPlugin.saved else { return nil }
        let origin = OnServerPlugin.origin(of: saved)
        if OnServerPlugin.origin(of: url) == origin { return false }
        // only the page itself: a frame going there is no reason to leave it
        if AccessSession.isSignInHost(url.host), navigationAction.targetFrame?.isMainFrame ?? true, let token = AccessToken.of(origin) {
            renewAndReload(token)
            return true
        }
        return nil
    }
}
