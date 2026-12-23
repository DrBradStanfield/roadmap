import Foundation

/// The engine can change over the air, so JavaScript gets only `native-token:<provider>`.
/// Swift supplies the token only for that provider's allowed HTTPS routes. Never follow redirects.
enum EngineHTTP {
    static let sentinelPrefix = "native-token:"

    struct Route: Equatable {
        let provider: String
        let method: String
        let host: String
        /// "*" is one Drive file id.
        let path: [String]
        var query: Set<String> = []
    }

    /// Intentionally excludes Dropbox delete_v2/get_metadata/longpoll and Drive DELETE/permissions.
    /// The api.dropboxapi.com calls go no further than the Inbox folder (`InboxCall`).
    static let routes: [Route] = [
        Route(provider: "dropbox", method: "POST", host: "content.dropboxapi.com", path: ["2", "files", "download"]),
        Route(provider: "dropbox", method: "POST", host: "content.dropboxapi.com", path: ["2", "files", "upload"]),
    ] + InboxCall.allCases.map { Route(provider: "dropbox", method: "POST", host: "api.dropboxapi.com", path: $0.path) } + [
        Route(provider: "google-drive", method: "GET", host: "www.googleapis.com", path: ["drive", "v3", "files"],
              query: ["q", "spaces", "fields", "pageSize", "pageToken"]),
        Route(provider: "google-drive", method: "POST", host: "www.googleapis.com", path: ["drive", "v3", "files"], query: ["fields"]),
        Route(provider: "google-drive", method: "GET", host: "www.googleapis.com", path: ["drive", "v3", "files", "*"], query: ["fields", "alt"]),
        Route(provider: "google-drive", method: "POST", host: "www.googleapis.com", path: ["upload", "drive", "v3", "files"], query: ["uploadType", "fields"]),
        Route(provider: "google-drive", method: "PATCH", host: "www.googleapis.com", path: ["upload", "drive", "v3", "files", "*"], query: ["uploadType", "fields"]),
    ]

    /// Keep these names lowercase. The check lowercases incoming names.
    static let headers: Set<String> = ["content-type", "dropbox-api-arg", "accept", "content-length"]
    /// Keep these names lowercase. Refuse them in any case on every route.
    static let credentialParameters: Set<String> = ["access_token", "authorization", "oauth_token", "key"]

    enum Refusal: Error, Equatable {
        case notAllowed
        /// An unexpected header, a credential in the query or the wrong sentinel.
        case credentialHeader
    }

    /// What goes out, less the token.
    struct Allowed {
        let provider: String
        let headers: [String: String]
        let body: Data?
        var inbox: InboxCall?
    }

    static func check(method: String, url: URL, headers: [String: String], body: Data? = nil, cursors: Set<String> = []) -> Result<Allowed, Refusal> {
        guard url.scheme == "https", url.user == nil, url.password == nil, url.port == nil || url.port == 443,
              let host = url.host()?.lowercased()
        else { return .failure(.notAllowed) }
        let segments = url.path(percentEncoded: true).split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
        guard let route = routes.first(where: { $0.method == method.uppercased() && $0.host == host && matches($0.path, segments) }) else {
            return .failure(.notAllowed)
        }
        let names = (URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).map(\.name)
        if names.contains(where: { credentialParameters.contains($0.lowercased()) }) { return .failure(.credentialHeader) }
        guard names.allSatisfy(route.query.contains), url.fragment == nil else { return .failure(.notAllowed) }
        var rest: [String: String] = [:]
        var authorization: String?
        for (name, value) in headers {
            let lower = name.lowercased()
            if lower == "authorization" {
                authorization = value
            } else if Self.headers.contains(lower) {
                rest[name] = value
            } else {
                return .failure(.credentialHeader)
            }
        }
        guard authorization == "Bearer \(sentinelPrefix)\(route.provider)" else { return .failure(.credentialHeader) }
        guard let call = InboxCall(path: route.path) else { return .success(Allowed(provider: route.provider, headers: rest, body: body)) }
        guard let built = call.body(body, cursors: cursors) else { return .failure(.notAllowed) }
        return .success(Allowed(provider: route.provider, headers: InboxCall.headers, body: built, inbox: call))
    }

    private static func matches(_ pattern: [String], _ segments: [String]) -> Bool {
        guard pattern.count == segments.count else { return false }
        return zip(pattern, segments).allSatisfy { want, got in
            want == "*" ? !got.isEmpty && got.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" } && got.allSatisfy(\.isASCII) : want == got
        }
    }

    /// Shared across engines because URLSession retains its delegate until invalidated.
    static let shared = session()

    static func session() -> URLSession {
        URLSession(configuration: configuration(), delegate: NoRedirects.shared, delegateQueue: nil)
    }

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpAdditionalHeaders = ["User-Agent": "HealthRoadmap"]
        #if DEBUG
        if DemoInbox.isOn { configuration.protocolClasses = [DemoInbox.Net.self] }
        #endif
        return configuration
    }
}

/// Set on both session and task so test sessions refuse redirects too.
/// URLSession returns the redirect response itself.
final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = NoRedirects()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
