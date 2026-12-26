import Foundation
import Security

/**
 * The Cloudflare Access service token of one server (the Android app's AccessToken.java). It lives in
 * the Keychain, on this iPhone only, with the origin it was entered for, and is never handed out for
 * another one.
 */
struct AccessToken: Codable {
    let origin: String
    let id: String
    let secret: String

    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "openNutrition.access",
        kSecAttrAccount as String: "serviceToken",
    ]

    static func of(_ origin: String?) -> AccessToken? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard let origin = origin, SecItemCopyMatching(q as CFDictionary, &found) == errSecSuccess, let data = found as? Data,
              let token = try? JSONDecoder().decode(AccessToken.self, from: data), token.origin == origin else { return nil }
        return token
    }

    func save() -> Bool {
        guard let data = try? JSONEncoder().encode(self) else { return false }
        let values: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        // over the one there is, which stays when this fails
        let status = SecItemUpdate(AccessToken.query as CFDictionary, values as CFDictionary)
        if status != errSecItemNotFound { return status == errSecSuccess }
        return SecItemAdd(AccessToken.query.merging(values) { $1 } as CFDictionary, nil) == errSecSuccess
    }

    static func clear() {
        SecItemDelete(query as CFDictionary)
    }
}

/**
 * Signs in to Cloudflare Access with a service token (the Android app's AccessSession.java).
 *
 * The web view cannot put the token's two headers on everything a page loads, so they are sent once,
 * with a request to /api/v1/health, and Access answers with its session cookie (CF_Authorization).
 * The plugin puts that cookie into the web view, which then loads the server like any other.
 */
final class AccessSession: NSObject, URLSessionTaskDelegate {
    struct Result {
        let status: Int
        let body: String
        /// Cloudflare's own cookies (CF_...).
        let cookies: [HTTPCookie]
    }

    static let health = "/api/v1/health"
    /// Tells an older openNutrition from another server, when its health check does not name the app.
    static let manifest = "/manifest.webmanifest"

    /// Access's sign-in lives on the team's own host, "example.cloudflareaccess.com".
    static func isSignInHost(_ host: String?) -> Bool {
        host?.lowercased().hasSuffix(".cloudflareaccess.com") ?? false
    }

    /// `done` runs on the main thread; nil when nothing answered.
    static func open(_ token: AccessToken, path: String = health, done: @escaping (Result?) -> Void) {
        // the token only ever travels encrypted
        guard token.origin.hasPrefix("https://"), let url = URL(string: token.origin + path) else { return done(nil) }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 8
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: config, delegate: AccessSession(), delegateQueue: nil)
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(token.id, forHTTPHeaderField: "CF-Access-Client-Id")
        request.setValue(token.secret, forHTTPHeaderField: "CF-Access-Client-Secret")
        session.dataTask(with: request) { data, response, _ in
            var result: Result?
            if let http = response as? HTTPURLResponse {
                let headers = http.allHeaderFields as? [String: String] ?? [:]
                let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: url).filter { $0.name.hasPrefix("CF_") }
                result = Result(status: http.statusCode, body: String(data: data ?? Data(), encoding: .utf8) ?? "", cookies: cookies)
            }
            DispatchQueue.main.async { done(result) }
        }.resume()
        session.finishTasksAndInvalidate()
    }

    /// A redirect would carry the token to wherever it points: a refusal is a redirect to the sign-in.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
