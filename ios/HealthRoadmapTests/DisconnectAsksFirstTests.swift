import SwiftUI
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

    // MARK: The inline ask on the Sync screen

    private typealias Ask = DisconnectAsk
    private let p = CloudProvider.dropbox
    private let q = CloudProvider.googleDrive

    /// Every state by every event (US-25 AC35).
    func testTheAskTransitionTable_US25_AC35() {
        let events: [Ask.Event] = [
            .tapped(p), .tapped(q),
            .answered(.definite, connected: p), .answered(.transient, connected: p), .answered(.unknown, connected: p),
            .answered(.expired, connected: p), .answered(.notHeld, connected: p), .answered(nil, connected: p),
            .answered(.definite, connected: q), .answered(.notHeld, connected: nil),
            .confirmed, .cancelled,
            .ended(.eraseRefused), .ended(.done(copied: true)), .ended(.done(copied: false)), .ended(.eraseUnsent),
            .ended(.failed), .ended(.refused), .ended(.unreachable),
            .providerChanged(p), .providerChanged(q), .providerChanged(nil),
        ]
        // Expected next state per event, in the order above.
        let table: [(Ask, [Ask])] = [
            (.idle, [.checking(p), .checking(q),
                     .idle, .idle, .idle, .idle, .idle, .idle, .idle, .idle,
                     .idle, .idle,
                     .idle, .idle, .idle, .idle, .idle, .idle, .idle,
                     .idle, .idle, .idle]),
            (.checking(p), [.checking(p), .checking(p),
                            .notErased(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .idle, .idle,
                            .checking(p), .checking(p),
                            .checking(p), .checking(p), .checking(p), .checking(p), .checking(p), .checking(p), .checking(p),
                            .checking(p), .idle, .idle]),
            (.confirm(p), [.confirm(p), .confirm(p),
                           .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p),
                           .closing(p), .idle,
                           .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p), .confirm(p),
                           .confirm(p), .idle, .idle]),
            (.notErased(p), [.notErased(p), .notErased(p),
                             .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p),
                             .closing(p), .idle,
                             .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p), .notErased(p),
                             .notErased(p), .idle, .idle]),
            (.closing(p), [.closing(p), .closing(p),
                           .closing(p), .closing(p), .closing(p), .closing(p), .closing(p), .closing(p), .closing(p), .closing(p),
                           .closing(p), .closing(p),
                           .notErased(p), .idle, .idle, .idle, .idle, .idle, .idle,
                           .closing(p), .idle, .idle]),
        ]
        for (state, nexts) in table {
            XCTAssertEqual(nexts.count, events.count, "\(state): one expected state per event")
            for (event, next) in zip(events, nexts) {
                XCTAssertEqual(Ask.transition(state, event), next, "\(state) + \(event)")
            }
        }
    }

    func testWorkingOnlyWhileAskingOrClosing_US25_AC35() {
        XCTAssertFalse(Ask.idle.working)
        XCTAssertTrue(Ask.checking(p).working)
        XCTAssertFalse(Ask.confirm(p).working)
        XCTAssertFalse(Ask.notErased(p).working)
        XCTAssertTrue(Ask.closing(p).working)
    }

    /// The question's Disconnect, in the pure layer: from the ordinary confirm not acknowledged,
    /// from the question acknowledged, from any other state nothing; it agrees with `confirmed`.
    func testThePressSaysWhetherItIsAcknowledged_US25_AC35() {
        XCTAssertEqual(Ask.press(.confirm(p))?.next, .closing(p))
        XCTAssertEqual(Ask.press(.confirm(p))?.acknowledging, false)
        XCTAssertEqual(Ask.press(.notErased(p))?.next, .closing(p))
        XCTAssertEqual(Ask.press(.notErased(p))?.acknowledging, true)
        for state in [Ask.idle, .checking(p), .closing(p)] { XCTAssertNil(Ask.press(state), "\(state)") }
        for state in [Ask.idle, .checking(p), .confirm(p), .notErased(p), .closing(p)] {
            XCTAssertEqual(Ask.transition(state, .confirmed), Ask.press(state)?.next ?? state, "\(state)")
        }
    }

    /// Every state but idle has a way out that the screen sends in that state: the engine's
    /// answer while asking, the row's two buttons on a question, the outcome while closing.
    func testEveryStateHasAnExitTheScreenSends_US25_AC35() {
        let exits: [(Ask, [Ask.Event])] = [
            (.checking(p), [.answered(nil, connected: p)]),
            (.confirm(p), [.confirmed, .cancelled]),
            (.notErased(p), [.confirmed, .cancelled]),
            (.closing(p), [.ended(.done(copied: true)), .ended(.eraseRefused)]),
        ]
        for (state, events) in exits {
            for event in events { XCTAssertNotEqual(Ask.transition(state, event), state, "\(state) + \(event) leaves it") }
        }
    }

    /// The engine's answer turned while the Disconnect ran: the question shows in the row, with
    /// no second ask.
    func testARefusalWhileClosingShowsTheQuestion_US25_AC35() {
        let closing = Ask.transition(.confirm(p), .confirmed)
        XCTAssertEqual(closing, .closing(p))
        XCTAssertEqual(Ask.transition(closing, .ended(.eraseRefused)), .notErased(p))
    }

    /// A second tap while the engine is asked does nothing.
    func testASecondTapWhileTheEngineIsAskedDoesNothing_US25_AC35() {
        let checking = Ask.transition(.idle, .tapped(p))
        XCTAssertEqual(Ask.transition(checking, .tapped(p)), checking)
        XCTAssertEqual(Ask.transition(checking, .tapped(q)), checking)
    }

    /// Another cloud connected, or none: what was asked for the old one goes.
    func testAProviderChangeResetsTheAsk_US25_AC35() {
        for state in [Ask.checking(p), .confirm(p), .notErased(p), .closing(p)] {
            XCTAssertEqual(Ask.transition(state, .providerChanged(q)), .idle, "\(state)")
            XCTAssertEqual(Ask.transition(state, .providerChanged(nil)), .idle, "\(state)")
            XCTAssertEqual(Ask.transition(state, .providerChanged(p)), state, "\(state): same cloud, unchanged")
        }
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

    // MARK: The row, drawn

    /// A rendering aid for the owner's look, not a behaviour test: it draws `DisconnectRow` in each
    /// state at an iPhone width (393 points, scale 3) on the grouped background, light and dark,
    /// and the two questions at the largest accessibility text size, writes PNGs to the temporary
    /// directory and prints their paths. It asserts only that each image was drawn. The row sits in
    /// a padded rounded card, not in a `List` (ImageRenderer does not draw one).
    func testDrawTheDisconnectRow_US25_AC35() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "disconnect-row")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let states: [(String, DisconnectAsk)] = [
            ("idle", .idle), ("checking", .checking(.dropbox)), ("confirm", .confirm(.dropbox)),
            ("notErased", .notErased(.dropbox)), ("closing", .closing(.dropbox)),
        ]
        var shots: [(String, DisconnectAsk, ColorScheme, DynamicTypeSize)] = []
        for (name, state) in states {
            shots.append(("\(name)-light", state, .light, .large))
            shots.append(("\(name)-dark", state, .dark, .large))
        }
        for (name, state) in states where name == "confirm" || name == "notErased" {
            shots.append(("\(name)-light-ax5", state, .light, .accessibility5))
            shots.append(("\(name)-dark-ax5", state, .dark, .accessibility5))
        }
        for (name, state, scheme, size) in shots {
            let row = DisconnectRow(ask: state, provider: .dropbox, disabled: false, disconnect: {}, cancel: {})
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10))
                .padding(16)
                .frame(width: 393)
                .background(Color(uiColor: .systemGroupedBackground))
                .environment(\.colorScheme, scheme)
                .dynamicTypeSize(size)
            let renderer = ImageRenderer(content: row)
            renderer.scale = 3
            let image = try XCTUnwrap(renderer.uiImage, name)
            XCTAssertGreaterThan(image.size.width, 0, name)
            XCTAssertGreaterThan(image.size.height, 0, name)
            let url = folder.appending(path: "\(name).png")
            try XCTUnwrap(image.pngData(), name).write(to: url)
            print("RENDERED \(url.path(percentEncoded: false))")
        }
    }

    // MARK: Words

    func testTheQuestionIsTheApprovedSentence_US25_AC35() {
        XCTAssertEqual(EraseText.notErased(.dropbox), "Your record in Dropbox was not erased. Disconnect anyway?")
        XCTAssertEqual(EraseText.notErased(.googleDrive), "Your record in Google Drive was not erased. Disconnect anyway?")
    }
}
