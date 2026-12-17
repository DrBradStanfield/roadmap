import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC78: the phone keeps a token reply only when the web would (health-core's readTokenReply,
/// token-reply.ts): a non-empty access token and a finite expiry, and at connect a non-empty refresh
/// token. The table (token-reply-cases.json, made by token-reply-cases.test.ts) is replayed here
/// against the native reader, so no token passes through the engine. Fake tokens only.
@MainActor
final class TokenReplyTableTests: XCTestCase {
    /// SHA-256 of the table's bytes this reader was checked against.
    static let tableSHA256 = "2a9e80bd6c6b3f89f3566df58d75917640e35f630bbc211003e0e44ae0c18ce9"

    private var tokens: TokenStore!

    override func setUp() async throws {
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
    }

    override func tearDown() async throws {
        for provider in CloudProvider.allCases { tokens.delete(provider) }
    }

    func testTheReaderKeepsWhatHealthCoreKeeps_US25_AC78() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "token-reply-cases", withExtension: "json"),
                                "the table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256,
                       "the table changed: check the reader, then update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 38)
        for row in cases {
            let body = try XCTUnwrap(row["body"] as? String), connect = try XCTUnwrap(row["connect"] as? Bool)
            // At connect, signIn refuses a reply with no refresh token ("gave no lasting sign-in").
            let reply = OAuthClient.TokenAnswerBody.read(Data(body.utf8))
            let got = connect ? reply.flatMap { $0.refreshToken == nil ? nil : $0 } : reply
            let want = row["reply"] as? [String: Any]
            let what = "\(connect ? "connect" : "refresh") case \(cases.firstIndex { ($0["body"] as? String) == body } ?? -1)"
            XCTAssertEqual(got == nil, want == nil, what)
            guard let got, let want else { continue }
            XCTAssertEqual(got.accessToken, want["access_token"] as? String, what)
            XCTAssertEqual(got.refreshToken, want["refresh_token"] as? String, what)
            XCTAssertEqual(got.expiresIn, want["expires_in"] as? Double, what)
        }
    }

    /// A refresh answer with no expiry, or an empty access token, is refused: the grant stays as it was.
    func testAnIncompleteRefreshAnswerKeepsTheGrant_US25_AC78() async throws {
        let bodies = [#"{"access_token":"test-token-good"}"#, #"{"access_token":"","expires_in":14400}"#]
        for provider in [CloudProvider.dropbox, .googleDrive] {
            for body in bodies {
                let saved = OAuthTokens(accessToken: "test-token-old", refreshToken: "test-refresh-good", expiresAt: .distantPast)
                try tokens.save(saved, for: provider)
                StubHTTP.handler = { _ in .init(body: Data(body.utf8)) }
                let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
                do {
                    _ = try await client.accessToken(provider, force: false)
                    XCTFail("\(provider): an incomplete answer gives no token")
                } catch {
                    XCTAssertEqual(error as? OAuthClient.Failure, .unreachable("\(provider.label) sign-in failed (200). Try again."), "\(provider)")
                }
                XCTAssertEqual(tokens.load(provider)?.accessToken, "test-token-old", "\(provider): nothing kept")
                XCTAssertEqual(tokens.load(provider)?.refreshToken, "test-refresh-good", "\(provider): the grant stays")
            }
        }
    }

    /// An empty refresh token in a refresh answer counts as none: the grant the phone had stays.
    func testAnEmptyRefreshTokenKeepsTheGrant_US25_AC78() async throws {
        try tokens.save(OAuthTokens(accessToken: "test-token-old", refreshToken: "test-refresh-good", expiresAt: .distantPast), for: .googleDrive)
        StubHTTP.handler = { _ in .init(body: Data(#"{"access_token":"test-token-new","refresh_token":"","expires_in":3600}"#.utf8)) }
        let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
        let token = try await client.accessToken(.googleDrive, force: false)
        XCTAssertEqual(token, "test-token-new")
        XCTAssertEqual(tokens.load(.googleDrive)?.refreshToken, "test-refresh-good")
    }

    /// At connect, an empty refresh token is no lasting sign-in, as the web refuses it.
    func testAConnectWithAnEmptyRefreshTokenIsRefused_US25_AC78() async throws {
        StubHTTP.handler = { _ in .init(body: Data(#"{"access_token":"test-token-good","refresh_token":"","expires_in":14400,"account_id":"dbid:test"}"#.utf8)) }
        let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
        do {
            _ = try await client.signIn(.dropbox) { url, _ in
                let state = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "state" }!.value!
                return URL(string: "db-xf96vqvjotm5xhx://2/token?code=the-code&state=\(state)")!
            }
            XCTFail("an empty refresh token is no lasting sign-in")
        } catch {
            XCTAssertEqual(error as? OAuthClient.Failure, .refused("Dropbox gave no lasting sign-in. Try again."))
        }
        XCTAssertNil(tokens.load(.dropbox))
    }
}
