import XCTest
@testable import HealthRoadmap

/// US-25 AC31: a token refresh that gets no answer gives up at the web's deadline
/// (TRANSFER_DEADLINE_MS.tokenRefresh, 5 s), not the platform's 60 s. The person
/// sees the same "did not answer" failure as a dead network, and the grant is kept.
/// That the Swift number matches the web's is pinned in ios/engine/token-refresh-deadline.test.ts.
@MainActor
final class TokenRefreshDeadlineTests: XCTestCase {
    private var tokens: TokenStore!

    override func setUp() async throws {
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
    }

    override func tearDown() async throws {
        for provider in CloudProvider.allCases { tokens.delete(provider) }
    }

    func testARefreshThatGetsNoAnswerGivesUpAtTheWebsDeadlineAndKeepsTheGrant() async throws {
        for provider in [CloudProvider.dropbox, .googleDrive] {
            try tokens.save(OAuthTokens(accessToken: "old", refreshToken: "r1", expiresAt: .distantPast), for: provider)
            StubHTTP.handler = { _ in .init(hang: true) }
            let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
            let started = Date()
            do {
                _ = try await client.accessToken(provider, force: false)
                XCTFail("a refresh with no answer gives no token")
            } catch {
                XCTAssertEqual(error as? OAuthClient.Failure,
                               .noAnswer("\(provider.label) did not answer. Check the connection and try again."),
                               "the dead-network failure, in its existing words, typed as no answer (US-25 AC16i)")
            }
            let waited = Date().timeIntervalSince(started)
            XCTAssertGreaterThanOrEqual(waited, 4.5, "\(provider): not before the deadline")
            XCTAssertLessThan(waited, 10, "\(provider): at the web's 5 s, not the platform's 60 s")
            XCTAssertEqual(tokens.load(provider)?.refreshToken, "r1", "\(provider): the grant is kept for the next try")
        }
    }

    func testOnlyTheRefreshIsBoundedNotTheSignInExchange() async throws {
        // The connect-time code exchange keeps the platform's bound, as the web's does
        // (US-09 AC13h covers the refresh only). It answers at 6 s, past the refresh deadline.
        StubHTTP.handler = { request in
            let body = Data(#"{"access_token":"a1","refresh_token":"r1","expires_in":14400,"account_id":"dbid:1"}"#.utf8)
            return .init(body: body, delay: request.url.path == "/oauth2/token" ? 6 : 0)
        }
        let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
        let signedIn = try await client.signIn(.dropbox) { url, _ in
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "state" }!.value!
            return URL(string: "db-xf96vqvjotm5xhx://2/token?code=the-code&state=\(state)")!
        }
        XCTAssertEqual(signedIn.tokens.refreshToken, "r1")
    }
}
