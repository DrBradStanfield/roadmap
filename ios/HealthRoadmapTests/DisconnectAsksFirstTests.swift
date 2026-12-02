import XCTest
@testable import HealthRoadmap

/// US-25 AC35: Disconnect asks first when the cloud did not take an erase made here; a switch
/// goes on as before. The engine's `cloudEraseHeld` door is scripted (each ask takes the next
/// answer), except in the last test, which runs the engine as it ships. Dropbox is on file with
/// its record open.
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
    /// `nil` in the list answers nothing (undefined). `door: false`: an engine without the door;
    /// `door: nil`: the engine as it ships, unscripted.
    private func open(_ answers: [String?], door: Bool? = true) async throws -> CloudSync {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let list = answers.map { $0.map { "'\($0)'" } ?? "undefined" }.joined(separator: ", ")
        let scripted = door == nil ? "" : door == true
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

    /// A switch never asks (owner ruling, 2 Dec 2026): on "definite" it goes on as before, so the
    /// Disconnect runs and the sign-in follows.
    func testASwitchGoesOnAsBeforeWhenTheDoorSaysDefinite_US25_AC35() async throws {
        let sync = try await open(["definite"])
        let outcome = try await sync.switchTo(.googleDrive, authenticate: cancelledSignIn)
        guard case .failed = outcome else { return XCTFail("the Disconnect ran, then the sign-in was cancelled: \(outcome)") }
        assertOnThePhone(sync)
    }

    func testASwitchStillWaitsOnTransient_US25_AC35() async throws {
        let sync = try await open(["transient"])
        guard case .stopped(.eraseUnsent) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("still waits") }
        assertStillOpen(sync)
    }

    // MARK: A real refusal, through the engine

    /// Dropbox refuses the erase's upload outright (403): the engine answers "definite". The
    /// question leaves the marker, tokens and session as they were (Cancel does nothing more);
    /// the yes ends as a plain Disconnect does: marker removed, tokens gone, the file on the phone.
    func testARefusedEraseAsksAndTheYesEndsAsAPlainDisconnect_US25_AC35() async throws {
        let fake = dropbox!
        var refuse = false
        StubHTTP.handler = { request in
            let arg = request.headers["dropbox-api-arg"] ?? ""
            if refuse, request.url.path.hasSuffix("/files/upload"), arg.contains("/health-roadmap.json") { return .init(status: 403) }
            return fake.answer(request)
        }
        let sync = try await open([], door: nil)
        refuse = true
        let erased = try await sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(erased?.success, false)
        XCTAssertEqual(erased?.erased, true, "made here, refused by the cloud")
        let marker = text("sync-pending")
        XCTAssertNotNil(marker, "the erase waits on the phone, marked pending")
        let connection = sync.connection
        let token = tokens.load(.dropbox)

        let asked = await sync.disconnectOutcome()
        XCTAssertEqual(asked, .eraseRefused)
        XCTAssertEqual(sync.connection, connection, "the session as it was")
        // Still pending. The ask's own retry (AC16i) failed again and marked it once more, so its
        // generation may rise; the marker is never removed by the question.
        XCTAssertNotNil(text("sync-pending"), "the marker stays")
        XCTAssertGreaterThanOrEqual(Int(text("sync-pending") ?? "") ?? 0, Int(marker ?? "") ?? 0)
        XCTAssertEqual(tokens.load(.dropbox), token, "the tokens as they were")
        XCTAssertEqual(text("sync-provider"), "dropbox")

        let outcome = await sync.disconnectOutcome(acknowledging: true)
        XCTAssertEqual(outcome, .done(copied: true))
        assertOnThePhone(sync)
        XCTAssertNil(text("sync-pending"), "the marker goes, as with any Disconnect")
        XCTAssertNotEqual((fake.record["meta"] as? [String: Any])?["eraseEpoch"] as? Int, 1, "the cloud never took it")
    }

    // MARK: The screen's one dialog per tap

    func testTheAskTransitionTable_US25_AC35() {
        let (p, q) = (CloudProvider.dropbox, CloudProvider.googleDrive)
        let rows: [(DisconnectAsk, DisconnectAsk.Event, DisconnectAsk)] = [
            (.idle, .tapped(p), .checking(p)),
            (.idle, .answered(.definite, connected: p), .idle),
            (.idle, .dismissed, .idle),
            (.checking(p), .tapped(q), .checking(p)),
            (.checking(p), .answered(.definite, connected: p), .notErased(p)),
            (.checking(p), .answered(.transient, connected: p), .confirm(p)),
            (.checking(p), .answered(.unknown, connected: p), .confirm(p)),
            (.checking(p), .answered(.expired, connected: p), .confirm(p)),
            (.checking(p), .answered(.notHeld, connected: p), .confirm(p)),
            (.checking(p), .answered(nil, connected: p), .confirm(p)),
            (.checking(p), .answered(.definite, connected: q), .idle),
            (.checking(p), .answered(.notHeld, connected: nil), .idle),
            (.checking(p), .dismissed, .checking(p)),
            (.confirm(p), .tapped(q), .checking(q)),
            (.confirm(p), .answered(.definite, connected: p), .confirm(p)),
            (.confirm(p), .dismissed, .idle),
            (.notErased(p), .tapped(p), .checking(p)),
            (.notErased(p), .answered(.notHeld, connected: p), .notErased(p)),
            (.notErased(p), .dismissed, .idle),
        ]
        for (state, event, next) in rows {
            XCTAssertEqual(DisconnectAsk.transition(state, event), next, "\(state) + \(event)")
        }
        XCTAssertEqual(DisconnectAsk.confirm(p).dialog, .confirm)
        XCTAssertEqual(DisconnectAsk.notErased(p).dialog, .notErased)
        XCTAssertEqual(DisconnectAsk.notErased(q).provider, q)
        XCTAssertNil(DisconnectAsk.idle.provider)
    }

    /// A dialog that never showed (a dropped presentation) does not stick: the next tap asks
    /// again and reaches a dialog.
    func testATapFromAStaleDialogAsksAgain_US25_AC35() {
        let stale = DisconnectAsk.notErased(.dropbox)
        let checking = DisconnectAsk.transition(stale, .tapped(.dropbox))
        XCTAssertEqual(checking, .checking(.dropbox))
        XCTAssertEqual(DisconnectAsk.transition(checking, .answered(.definite, connected: .dropbox)), .notErased(.dropbox))
        XCTAssertEqual(DisconnectAsk.transition(checking, .answered(.notHeld, connected: .dropbox)), .confirm(.dropbox))
    }

    /// A second tap while the engine is asked does nothing: no dialog, still asking, buttons off.
    func testASecondTapWhileTheEngineIsAskedDoesNothing_US25_AC35() {
        let checking = DisconnectAsk.transition(.idle, .tapped(.dropbox))
        XCTAssertTrue(checking.checking)
        XCTAssertNil(checking.dialog)
        XCTAssertEqual(DisconnectAsk.transition(checking, .tapped(.dropbox)), checking)
        XCTAssertEqual(DisconnectAsk.transition(checking, .tapped(.googleDrive)), checking)
    }

    /// The tap asks the same door the Disconnect asks; an unknown word reads as nothing.
    func testTheTapReadsTheDoor_US25_AC35() async throws {
        for (answer, read) in [("definite", .definite), ("transient", .transient), ("a-word-this-build-does-not-know", nil)] as [(String, HealthEngine.EraseHeld?)] {
            let sync = try await open([answer])
            let held = await sync.eraseHeld()
            XCTAssertEqual(held, read, answer)
            assertStillOpen(sync)
        }
    }

    // MARK: Words

    func testTheQuestionIsTheApprovedSentence_US25_AC35() {
        XCTAssertEqual(EraseText.notErased(.dropbox), "Your record in Dropbox was not erased. Disconnect anyway?")
        XCTAssertEqual(EraseText.notErased(.googleDrive), "Your record in Google Drive was not erased. Disconnect anyway?")
    }
}
