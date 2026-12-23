import XCTest
@testable import HealthRoadmap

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
        // The code exchange keeps the platform's timeout. Its reply comes after 6 seconds.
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
