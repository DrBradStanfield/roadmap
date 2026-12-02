import XCTest
@testable import HealthRoadmap

/// US-25 AC35: Disconnect and a switch ask first when the cloud did not take an erase made here.
/// The engine's `cloudEraseHeld` door is scripted: each ask takes the next answer. Dropbox is on
/// file with its record open; nothing else of the engine is changed.
@MainActor
final class DisconnectAsksFirstTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Disconnect Asks First \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        tokens.delete(.googleDrive)
        try? FileManager.default.removeItem(at: folder)
    }

    /// Dropbox on file and open, on an engine whose door answers `answers` in turn ('none' after);
    /// `nil` in the list answers nothing (undefined). `door: false`: an engine without the door.
    private func open(_ answers: [String?], door: Bool = true) async throws -> CloudSync {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let list = answers.map { $0.map { "'\($0)'" } ?? "undefined" }.joined(separator: ", ")
        let scripted = door
            ? "HealthEngine = (function (e) { var o = Object.assign({}, e), a = [\(list)]; o.cloudEraseHeld = function () { return Promise.resolve(a.length ? a.shift() : 'none'); }; return o; })(HealthEngine);"
            : "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.cloudEraseHeld; return o; })(HealthEngine);"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + scripted, sourceURL: nil, session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        return sync
    }

    private func text(_ name: String) -> String? {
        try? String(contentsOf: folder.appending(path: name), encoding: .utf8)
    }

    /// Nothing closed: the session open, the provider file and the tokens kept.
    private func assertStillOpen(_ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) {
        guard case .open = sync.connection else { return XCTFail("something closed: \(sync.connection)", file: file, line: line) }
        XCTAssertEqual(sync.provider, .dropbox, file: file, line: line)
        XCTAssertEqual(text("sync-provider"), "dropbox", "the provider file stays", file: file, line: line)
        XCTAssertNotNil(tokens.load(.dropbox), "the tokens stay", file: file, line: line)
    }

    /// Disconnected, as today.
    private func assertOnThePhone(_ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertNil(sync.provider, file: file, line: line)
        XCTAssertNil(text("sync-provider"), file: file, line: line)
        XCTAssertNil(tokens.load(.dropbox), file: file, line: line)
    }

    private let noSignIn: OAuthClient.Authenticate = { _, _ in
        XCTFail("no sign-in sheet shows")
        throw OAuthClient.Failure.cancelled
    }

    private let cancelledSignIn: OAuthClient.Authenticate = { _, _ in throw OAuthClient.Failure.cancelled }

    // MARK: Disconnect

    func testADefiniteRefusalAsksFirstAndClosesNothing_US25_AC35() async throws {
        let sync = try await open(["definite"])
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .eraseRefused)
        assertStillOpen(sync)
    }

    func testYesClosesWhenTheDoorStillSaysDefinite_US25_AC35() async throws {
        let sync = try await open(["definite", "definite"])
        let first = await sync.disconnectOutcome()
        XCTAssertEqual(first, .eraseRefused)
        let second = await sync.disconnectOutcome(acknowledging: true)
        XCTAssertEqual(second, .done(copied: true))
        assertOnThePhone(sync)
    }

    func testYesClosesWhenTheDoorNowSaysNone_US25_AC35() async throws {
        let sync = try await open(["definite", "none"])
        let first = await sync.disconnectOutcome()
        XCTAssertEqual(first, .eraseRefused)
        let second = await sync.disconnectOutcome(acknowledging: true)
        XCTAssertEqual(second, .done(copied: true))
        assertOnThePhone(sync)
    }

    func testYesStillWaitsWhenTheDoorNowSaysTransient_US25_AC35() async throws {
        let sync = try await open(["definite", "transient"])
        let first = await sync.disconnectOutcome()
        XCTAssertEqual(first, .eraseRefused)
        let second = await sync.disconnectOutcome(acknowledging: true)
        XCTAssertEqual(second, .eraseUnsent)
        assertStillOpen(sync)
    }

    /// Every other answer runs today's Disconnect: no question.
    func testEveryOtherAnswerDisconnectsAsBefore_US25_AC35() async throws {
        for answer in ["unknown", "expired", "none", nil, "a-word-this-build-does-not-know"] as [String?] {
            let sync = try await open([answer])
            let first = await sync.disconnectOutcome()
            XCTAssertEqual(first, .done(copied: true), "\(answer ?? "nothing")")
            assertOnThePhone(sync)
            try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        }
    }

    func testAnEngineWithoutTheDoorDisconnectsAsBefore_US25_AC35() async throws {
        let sync = try await open([], door: false)
        let first = await sync.disconnectOutcome()
        XCTAssertEqual(first, .done(copied: true))
        assertOnThePhone(sync)
    }

    func testTransientStillHoldsWithNoQuestion_US25_AC35() async throws {
        let sync = try await open(["transient"])
        let first = await sync.disconnectOutcome()
        XCTAssertEqual(first, .eraseUnsent)
        assertStillOpen(sync)
    }

    // MARK: Switch

    func testASwitchAsksFirstAndStartsNoSignIn_US25_AC35() async throws {
        let sync = try await open(["definite"])
        let outcome = try await sync.switchTo(.googleDrive, authenticate: noSignIn)
        guard case .stopped(.eraseRefused) = outcome else { return XCTFail("the switch asks first: \(outcome)") }
        XCTAssertNil(SyncStatusText.switchEnded(outcome, from: .dropbox, to: .googleDrive, connected: sync.provider), "the question, not a message")
        assertStillOpen(sync)
        XCTAssertNil(tokens.load(.googleDrive))
    }

    func testASwitchGoesOnAfterYes_US25_AC35() async throws {
        let sync = try await open(["definite", "definite"])
        guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("asks first") }
        let outcome = try await sync.switchTo(.googleDrive, authenticate: cancelledSignIn, acknowledging: true)
        guard case .failed = outcome else { return XCTFail("the Disconnect ran, then the sign-in was cancelled: \(outcome)") }
        assertOnThePhone(sync)
    }

    func testASwitchAfterYesStillWaitsOnTransient_US25_AC35() async throws {
        let sync = try await open(["definite", "transient"])
        guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("asks first") }
        guard case .stopped(.eraseUnsent) = try await sync.switchTo(.googleDrive, authenticate: noSignIn, acknowledging: true) else { return XCTFail("still waits") }
        assertStillOpen(sync)
    }

    // MARK: Words

    func testTheQuestionIsTheApprovedSentence_US25_AC35() {
        XCTAssertEqual(EraseText.notErased(.dropbox), "Your record in Dropbox was not erased. Disconnect anyway?")
        XCTAssertEqual(EraseText.notErased(.googleDrive), "Your record in Google Drive was not erased. Disconnect anyway?")
    }
}
