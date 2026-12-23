import Foundation

/// The phone holds no client secret. Tokens go directly between the phone and provider.
@MainActor
final class OAuthClient {
    typealias Authenticate = (_ url: URL, _ callbackScheme: String) async throws -> URL

    enum Failure: LocalizedError, Equatable {
        case cancelled
        case refused(String)
        case signInAgain
        case unreachable(String)
        /// The token endpoint did not answer. A retry may succeed.
        case noAnswer(String)

        var errorDescription: String? {
            switch self {
            case .cancelled: "Sign-in was cancelled."
            case .refused(let why): why
            case .signInAgain: "Sign in again to keep syncing."
            case .unreachable(let why), .noAnswer(let why): why
            }
        }
    }

    /// Check the account before calling keep. Another account must never replace the connected one's tokens.
    struct SignedIn: Sendable {
        let provider: CloudProvider
        let tokens: OAuthTokens
        /// Dropbox account_id or Drive about.user.permissionId. drive.file gives no ID token.
        let account: String
        /// Nil if absent or unverified by Dropbox. Kept only on the phone, never logged.
        let email: String?
    }

    #if DEBUG
    var tokens: TokenStore
    #else
    private let tokens: TokenStore
    #endif
    private let session: URLSession
    private let now: () -> Date
    private let clientId: (CloudProvider) -> String
    private var refreshing: [CloudProvider: Task<OAuthTokens, Error>] = [:]

    init(tokens: TokenStore = TokenStore(), session: URLSession = .shared, now: @escaping () -> Date = Date.init,
         clientId: @escaping (CloudProvider) -> String = { $0.clientId }) {
        self.tokens = tokens
        self.session = session
        self.now = now
        self.clientId = clientId
    }

    func authorizeURL(_ provider: CloudProvider, pkce: PKCE) -> URL {
        var parts = URLComponents(url: provider.authorizeURL, resolvingAgainstBaseURL: false)!
        let query = [
            "client_id": clientId(provider),
            "response_type": "code",
            "redirect_uri": provider.redirectURI,
            "code_challenge": pkce.challenge,
            "code_challenge_method": "S256",
            "state": pkce.state,
        ].merging(provider.extraAuthorizeParameters) { $1 }
        parts.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        return parts.url!
    }

    func signIn(_ provider: CloudProvider, authenticate: Authenticate) async throws -> SignedIn {
        guard !clientId(provider).isEmpty else { throw Failure.refused("\(provider.label) sign-in is not set up in this build yet.") }
        let pkce = PKCE()
        let returned: URL
        do {
            returned = try await authenticate(authorizeURL(provider, pkce: pkce), provider.callbackScheme)
        } catch {
            throw Failure.cancelled
        }
        let code = try Self.code(from: returned, state: pkce.state)
        let answer = try await post(provider, [
            "grant_type": "authorization_code",
            "code": code,
            "client_id": clientId(provider),
            "redirect_uri": provider.redirectURI,
            "code_verifier": pkce.verifier,
        ])
        guard let refresh = answer.refreshToken else { throw Failure.refused("\(provider.label) gave no lasting sign-in. Try again.") }
        // Users can untick drive.file during consent, leaving the app no file access.
        if provider == .googleDrive, !(answer.scope ?? "").split(separator: " ").contains(Substring(CloudProvider.driveFileScope)) {
            throw Failure.refused("Allow access to the files this app creates in Google Drive, or the record cannot sync.")
        }
        let kept = OAuthTokens(accessToken: answer.accessToken, refreshToken: refresh, expiresAt: expiry(answer))
        let (account, email) = if provider == .dropbox {
            (answer.accountId, await dropboxEmail(answer.accessToken))
        } else {
            try await driveAccount(answer.accessToken)
        }
        guard let account, !account.isEmpty else { throw Failure.refused("\(provider.label) did not say which account signed in. Try again.") }
        return SignedIn(provider: provider, tokens: kept, account: account, email: email)
    }

    private func dropboxEmail(_ accessToken: String) async -> String? {
        var request = URLRequest(url: URL(string: "https://api.dropboxapi.com/2/users/get_current_account")!)
        request.httpMethod = "POST"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("null".utf8)
        request.timeoutInterval = 5
        guard let (data, response) = try? await session.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200,
              let account = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              account["email_verified"] as? Bool == true, let email = account["email"] as? String, !email.isEmpty
        else { return nil }
        return email.lowercased()
    }

    func keep(_ signedIn: SignedIn) throws {
        try tokens.save(signedIn.tokens, for: signedIn.provider)
    }

    /// Drive's about endpoint answers under drive.file alone.
    private func driveAccount(_ accessToken: String) async throws -> (String?, String?) {
        var request = URLRequest(url: URL(string: "https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)")!)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await session.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw Failure.unreachable("Google Drive did not answer. Check the connection and try again.")
        }
        let user = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["user"] as? [String: Any]
        let email = (user?["emailAddress"] as? String).flatMap { $0.isEmpty ? nil : $0.lowercased() }
        return (user?["permissionId"] as? String, email)
    }

    func accessToken(_ provider: CloudProvider, force: Bool) async throws -> String {
        guard let saved = tokens.load(provider) else { throw Failure.signInAgain }
        if !force, now() < saved.expiresAt.addingTimeInterval(-60) { return saved.accessToken }
        if let running = refreshing[provider] { return try await running.value.accessToken }
        let task = Task { try await self.refresh(provider, saved) }
        refreshing[provider] = task
        defer { refreshing[provider] = nil }
        return try await task.value.accessToken
    }

    /// Signing out leaves the cloud file untouched.
    @discardableResult
    func signOut(_ provider: CloudProvider) -> Bool {
        tokens.delete(provider)
    }

    static let refreshDeadline: TimeInterval = 5

    private func refresh(_ provider: CloudProvider, _ saved: OAuthTokens) async throws -> OAuthTokens {
        let answer = try await post(provider, [
            "grant_type": "refresh_token",
            "refresh_token": saved.refreshToken,
            "client_id": clientId(provider),
        ], timeout: Self.refreshDeadline)
        // Google may rotate the refresh token; Dropbox keeps the one it gave.
        let next = OAuthTokens(accessToken: answer.accessToken, refreshToken: answer.refreshToken ?? saved.refreshToken, expiresAt: expiry(answer))
        // Saving a replaced grant would undo Disconnect or sync as the old account.
        guard tokens.load(provider)?.refreshToken == saved.refreshToken else { throw Failure.signInAgain }
        try tokens.save(next, for: provider)
        return next
    }

    private func expiry(_ answer: TokenAnswerBody) -> Date {
        now().addingTimeInterval(answer.expiresIn)
    }

    static func code(from url: URL, state: String) throws -> String {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value }
        guard value("state") == state else { throw Failure.refused("That sign-in did not come from this app. Try again.") }
        if value("error") == "access_denied" { throw Failure.cancelled }
        guard let code = value("code"), !code.isEmpty else { throw Failure.refused("The sign-in returned no code. Try again.") }
        return code
    }

    struct TokenAnswerBody: Equatable {
        let accessToken: String
        let refreshToken: String?
        let expiresIn: Double // seconds
        let scope: String?
        let accountId: String?

        static func read(_ data: Data) -> Self? {
            guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            func text(_ key: String) -> String? { (body[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
            // JSON true and false arrive as NSNumber too: an expiry is a number, never a Boolean.
            guard let access = text("access_token"), let expiry = body["expires_in"] as? NSNumber,
                  CFGetTypeID(expiry) != CFBooleanGetTypeID(), expiry.doubleValue.isFinite
            else { return nil }
            return Self(accessToken: access, refreshToken: text("refresh_token"), expiresIn: expiry.doubleValue,
                        scope: body["scope"] as? String, accountId: body["account_id"] as? String)
        }
    }

    private func post(_ provider: CloudProvider, _ form: [String: String], timeout: TimeInterval? = nil) async throws -> TokenAnswerBody {
        var request = URLRequest(url: provider.tokenURL)
        if let timeout { request.timeoutInterval = timeout }
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(Self.formBody(form).utf8)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw Failure.noAnswer("\(provider.label) did not answer. Check the connection and try again.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 400 || status == 401 { throw Failure.signInAgain }
        guard status == 200, let body = TokenAnswerBody.read(data) else {
            throw Failure.unreachable("\(provider.label) sign-in failed (\(status)). Try again.")
        }
        return body
    }

    static func formBody(_ form: [String: String]) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        return form.sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }
            .joined(separator: "&")
    }
}
