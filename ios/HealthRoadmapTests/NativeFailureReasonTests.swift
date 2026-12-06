import XCTest
@testable import HealthRoadmap

/// A CloudPort whose every token ask fails for one cause.
@MainActor
final class NoTokenPort: CloudPort {
    var cause = TokenCause.noAnswer
    func accessToken(provider: String, force: Bool) async -> TokenAnswer { .failed("Words shown.", cause: cause) }
    func notify(_ news: HealthEngine.CloudNews, session: Int) {}
}

/// US-25 AC16i (lead H134): a request the app answers with no response carries a typed reason
/// beside its words (ios/engine/shim.ts NativeFailure), and a token it could not give carries
/// its cause (TokenCause). The engine reads the reason; the words are unchanged.
@MainActor
final class NativeFailureReasonTests: XCTestCase {
    /// Held here: the engine keeps its port weakly.
    private let port = TokenPort()

    private func engine(_ port: CloudPort) throws -> HealthEngine {
        let engine = try HealthEngine(session: StubHTTP.session())
        engine.blocking { $0.attach(port, phone: PhoneFiles(record: nil, pending: nil)) }
        return engine
    }

    /// One fetch to `url`; answers what the shim rejected with, as JSON: [TypeError?, words, reason].
    private func failure(_ engine: HealthEngine, _ url: String = "https://content.dropboxapi.com/2/files/download") async throws -> String {
        try await engine.settleScript("""
            fetch('\(url)', { method: 'POST', headers: { Authorization: 'Bearer native-token:dropbox' } })
              .then(() => 'answered', (e) => JSON.stringify([e instanceof TypeError, e.message, e.native ?? null]))
            """)
    }

    func testARequestTheAllowListRefusesCarriesRefused() async throws {
        let answer = try await failure(engine(port), "https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings")
        XCTAssertEqual(answer, #"[true,"This app does not send that request.",{"kind":"refused"}]"#)
    }

    func testANetworkFailureCarriesItsURLErrorCode() async throws {
        let engine = try engine(port)
        for code in [URLError.Code.notConnectedToInternet, .dataNotAllowed, .serverCertificateHasBadDate, .badServerResponse] {
            StubHTTP.handler = { _ in .init(failure: code) }
            let answer = try await failure(engine)
            XCTAssertTrue(answer.hasSuffix(#",{"kind":"network","code":\#(code.rawValue)}]"#), "\(code.rawValue): \(answer)")
            XCTAssertTrue(answer.hasPrefix("[true,"), "still a TypeError")
        }
    }

    func testARequestWithNoTokenCarriesItsCauseAndItsWordsAreUnchanged() async throws {
        let port = NoTokenPort()
        let engine = try engine(port)
        for cause in [TokenCause.signIn, .noAnswer, .other] {
            port.cause = cause
            let answer = try await failure(engine)
            XCTAssertEqual(answer, #"[true,"Not signed in.",{"kind":"no-token","cause":"\#(cause.rawValue)"}]"#)
        }
    }

    func testTheEnginesTokenAskGetsTheCauseAsItsFourthArgument() async throws {
        let port = NoTokenPort()
        let engine = try engine(port)
        for (cause, signIn) in [(TokenCause.signIn, true), (.noAnswer, false), (.other, false)] {
            port.cause = cause
            let answer = try await engine.settleScript("""
                new Promise((done) => __native.accessToken('dropbox', false, (token, error, signIn, cause) => done([token, error, signIn, cause].join('|'))))
                """)
            XCTAssertEqual(answer, "|Words shown.|\(signIn)|\(cause.rawValue)")
        }
    }

    func testATokenEndpointWithNoAnswerIsNoAnswerAndOneThatFailsIsNot() async throws {
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        defer { tokens.delete(.dropbox) }
        let client = OAuthClient(tokens: tokens, session: StubHTTP.session())
        let cases: [(StubHTTP.Answer, OAuthClient.Failure)] = [
            (.init(offline: true), .noAnswer("Dropbox did not answer. Check the connection and try again.")),
            (.init(status: 500), .unreachable("Dropbox sign-in failed (500). Try again.")),
        ]
        for (stub, expected) in cases {
            try tokens.save(OAuthTokens(accessToken: "old", refreshToken: "r1", expiresAt: .distantPast), for: .dropbox)
            StubHTTP.handler = { _ in stub }
            do {
                _ = try await client.accessToken(.dropbox, force: false)
                XCTFail("no token")
            } catch {
                XCTAssertEqual(error as? OAuthClient.Failure, expected)
            }
        }
    }

    func testCloudSyncMapsEachTokenFailureToItsCause() async throws {
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        let folder = FileManager.default.temporaryDirectory.appending(path: "NativeFailureReasonTests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer {
            tokens.delete(.dropbox)
            try? FileManager.default.removeItem(at: folder)
        }
        // No cloud on file, so nothing opens: only the token mapping runs.
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        func cause(_ stub: StubHTTP.Answer?) async throws -> TokenCause? {
            tokens.delete(.dropbox)
            if let stub {
                try tokens.save(OAuthTokens(accessToken: "old", refreshToken: "r1", expiresAt: .distantPast), for: .dropbox)
                StubHTTP.handler = { _ in stub }
            }
            guard case .failed(_, let cause) = await sync.accessToken(provider: "dropbox", force: false) else { return nil }
            return cause
        }
        let offline = try await cause(.init(offline: true))
        XCTAssertEqual(offline, .noAnswer)
        let status = try await cause(.init(status: 503))
        XCTAssertEqual(status, .other)
        let revoked = try await cause(.init(status: 400))
        XCTAssertEqual(revoked, .signIn)
        let none = try await cause(nil)
        XCTAssertEqual(none, .signIn)
    }
}
