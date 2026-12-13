import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC36: switching cloud asks first when the old cloud's record was not erased. The
/// engine's `cloudEraseHeld` door is scripted (each ask takes the next answer), except in the
/// end-to-end test, which runs the engine as it ships. Dropbox is on file with its record open;
/// the switch goes to Google Drive, whose sign-in the tests cancel or never reach.
@MainActor
final class SwitchAsksFirstTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Switch Asks First \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try saveToken()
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

    private func saveToken() throws {
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
    }

    /// Dropbox on file and open, on an engine whose door answers `answers` in turn ('none' after), each
    /// as the real door does, in the envelope (US-25 AC52).
    /// `scripted: false`: the engine as it ships.
    private func open(_ answers: [String], scripted: Bool = true) async throws -> CloudSync {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let list = answers.map { "{ ok: true, value: '\($0)' }" }.joined(separator: ", ")
        let script = scripted
            ? "HealthEngine = (function (e) { var o = Object.assign({}, e), a = [\(list)]; o.cloudEraseHeld = function () { return Promise.resolve(a.length ? a.shift() : { ok: true, value: 'none' }); }; return o; })(HealthEngine);"
            : ""
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + script, sourceURL: nil, session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        return sync
    }

    private func text(_ name: String) -> String? {
        try? String(contentsOf: folder.appending(path: name), encoding: .utf8)
    }

    /// Nothing closed: the session open, the provider file and the old cloud's tokens kept.
    private func assertStillOpen(_ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) {
        guard case .open = sync.connection else { return XCTFail("something closed: \(sync.connection)", file: file, line: line) }
        XCTAssertEqual(sync.provider, .dropbox, file: file, line: line)
        XCTAssertEqual(text("sync-provider"), "dropbox", "the provider file stays", file: file, line: line)
        XCTAssertNotNil(tokens.load(.dropbox), "the old cloud's tokens stay", file: file, line: line)
    }

    /// Dropbox closed and the Google sign-in reached (and cancelled): the switch ran as any does.
    private func assertSwitched(_ outcome: CloudSync.SwitchOutcome, _ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) {
        guard case .failed(let error) = outcome, error as? OAuthClient.Failure == .cancelled else {
            return XCTFail("the Disconnect ran, then the sign-in was cancelled: \(outcome)", file: file, line: line)
        }
        XCTAssertNil(sync.provider, file: file, line: line)
        XCTAssertNil(text("sync-provider"), file: file, line: line)
        XCTAssertNil(tokens.load(.dropbox), file: file, line: line)
    }

    private let noSignIn: OAuthClient.Authenticate = { _, _ in
        XCTFail("no sign-in sheet shows")
        throw OAuthClient.Failure.cancelled
    }

    private let cancelledSignIn: OAuthClient.Authenticate = { _, _ in throw OAuthClient.Failure.cancelled }

    // MARK: The switch

    func testADefiniteRefusalStopsTheSwitchAndClosesNothing_US25_AC36() async throws {
        let sync = try await open(["definite"])
        guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else {
            return XCTFail("the switch stops for the question")
        }
        assertStillOpen(sync)
    }

    /// Every answer but "definite" and "transient" switches as before: no question.
    func testEveryOtherAnswerSwitchesAsBefore_US25_AC36() async throws {
        for answer in ["unknown", "expired", "none"] {
            let sync = try await open([answer])
            assertSwitched(try await sync.switchTo(.googleDrive, authenticate: cancelledSignIn), sync)
            try saveToken()
        }
    }

    func testTransientStillHoldsWithNoQuestion_US25_AC36() async throws {
        let sync = try await open(["transient"])
        guard case .stopped(.eraseUnsent) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("still waits") }
        assertStillOpen(sync)
    }

    /// The yes asks the door again: "definite" or "none" switches.
    func testYesSwitchesWhenTheDoorSaysDefiniteOrNone_US25_AC36() async throws {
        for second in ["definite", "none"] {
            let sync = try await open(["definite", second])
            guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("asks first") }
            assertSwitched(try await sync.switchTo(.googleDrive, acknowledging: true, authenticate: cancelledSignIn), sync)
            try saveToken()
        }
    }

    func testYesStillWaitsWhenTheDoorNowSaysTransient_US25_AC36() async throws {
        let sync = try await open(["definite", "transient"])
        guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("asks first") }
        guard case .stopped(.eraseUnsent) = try await sync.switchTo(.googleDrive, acknowledging: true, authenticate: noSignIn) else { return XCTFail("still waits") }
        assertStillOpen(sync)
    }

    /// Dropbox refuses the erase's upload outright (403): the engine answers "definite". The switch
    /// stops with the marker, the tokens and the session as they were; the yes switches and the
    /// marker goes, as with any switch.
    func testARefusedEraseStopsTheSwitchAndTheYesSwitches_US25_AC36() async throws {
        let fake = dropbox!
        var refuse = false
        StubHTTP.handler = { request in
            let arg = request.headers["dropbox-api-arg"] ?? ""
            if refuse, request.url.path.hasSuffix("/files/upload"), arg.contains("/health-roadmap.json") { return .init(status: 403) }
            return fake.answer(request)
        }
        let sync = try await open([], scripted: false)
        refuse = true
        let erased = try await sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(erased?.erased, true, "made here, refused by the cloud")
        XCTAssertNotNil(text("sync-pending"), "the erase waits on the phone, marked pending")
        let connection = sync.connection
        let token = tokens.load(.dropbox)

        guard case .stopped(.eraseRefused) = try await sync.switchTo(.googleDrive, authenticate: noSignIn) else { return XCTFail("asks first") }
        XCTAssertEqual(sync.connection, connection, "the session as it was")
        XCTAssertNotNil(text("sync-pending"), "the marker stays")
        XCTAssertEqual(tokens.load(.dropbox), token, "the tokens as they were")
        assertStillOpen(sync)

        assertSwitched(try await sync.switchTo(.googleDrive, acknowledging: true, authenticate: cancelledSignIn), sync)
        XCTAssertNil(text("sync-pending"), "the marker goes, as with any switch")
    }

    // MARK: The row's state

    private typealias Ask = DisconnectAsk
    private let p = CloudProvider.dropbox
    private let q = CloudProvider.googleDrive
    private var to: Ask.Purpose { .switchTo(q) }

    /// Every state, Disconnect's and the switch's, by every event (US-25 AC36). Each row lists the
    /// events that move the state; every other event leaves it as it is.
    func testTheAskTransitionTableWithBothPurposes_US25_AC36() {
        let other = Ask.Purpose.switchTo(p) // a switch purpose this row is not for
        let events: [Ask.Event] = [
            .tapped(p, for: to), .tapped(p), .tapped(q, for: other), .tapped(p, for: other), // 0-3
            .answered(.definite, connected: p), .answered(.transient, connected: p), .answered(.deliveryUnknown, connected: p), // 4-6
            .answered(.expired, connected: p), .answered(.notHeld, connected: p), .answered(nil, connected: p), // 7-9
            .answered(.definite, connected: nil), .answered(.definite, connected: q), // 10-11
            .confirmed, .cancelled, // 12-13
            .ended(.eraseRefused, from: p, for: to), .ended(.done(copied: true), from: p, for: to), // 14-15
            .ended(.done(copied: false), from: p, for: to), .ended(.eraseUnsent, from: p, for: to), // 16-17
            .ended(.refused, from: p, for: to), .ended(.failed, from: p, for: to), .ended(.unreachable, from: p, for: to), // 18-20
            .ended(.eraseRefused, from: p), .ended(.done(copied: true), from: p), // 21-22: Disconnect's
            .ended(.eraseRefused, from: q, for: to), // 23: a run from another cloud
            .providerChanged(p), .providerChanged(q), .providerChanged(nil), // 24-26
        ]
        let answers = Array(5...9)
        let switchEnds = Array(15...20)
        func row(_ state: Ask, _ moves: [Int: Ask]) -> (Ask, [Ask]) {
            (state, events.indices.map { moves[$0] ?? state })
        }
        func many(_ indices: [Int], _ next: Ask) -> [Int: Ask] {
            Dictionary(uniqueKeysWithValues: indices.map { ($0, next) })
        }
        let gone = many([25, 26], .idle)
        let table: [(Ask, [Ask])] = [
            row(.idle, [0: .checking(p, for: to), 1: .checking(p), 2: .checking(q, for: other), 3: .checking(p, for: other)]),
            row(.checking(p, for: to), gone.merging(many(answers, .confirm(p, for: to))) { a, _ in a }
                .merging([4: .notErased(p, for: to), 10: .idle, 11: .idle]) { _, b in b }),
            row(.checking(p), gone.merging(many(answers, .confirm(p))) { a, _ in a }
                .merging([4: .notErased(p), 10: .idle, 11: .idle]) { _, b in b }),
            row(.confirm(p, for: to), gone.merging([12: .closing(p, for: to), 13: .idle]) { _, b in b }),
            row(.confirm(p), gone.merging([12: .closing(p), 13: .idle]) { _, b in b }),
            row(.notErased(p, for: to), gone.merging([12: .closing(p, for: to), 13: .idle]) { _, b in b }),
            row(.notErased(p), gone.merging([12: .closing(p), 13: .idle]) { _, b in b }),
            // A switch's run ends only on its own outcome: not Disconnect's (21, 22), not another cloud's (23).
            row(.closing(p, for: to), gone.merging(many(switchEnds, .idle)) { a, _ in a }
                .merging([14: .notErased(p, for: to)]) { _, b in b }),
            // Disconnect's run ends only on Disconnect's outcome, never a switch's (14-20).
            row(.closing(p), gone.merging([21: .notErased(p), 22: .idle]) { _, b in b }),
        ]
        for (state, nexts) in table {
            for (index, (event, next)) in zip(events, nexts).enumerated() {
                XCTAssertEqual(Ask.transition(state, event), next, "\(state) + [\(index)] \(event)")
            }
        }
    }

    /// What a press does, decided in the pure layer the rows call: at rest it asks the engine; a
    /// second tap while it asks does nothing; the confirm's yes runs NOT acknowledged and the
    /// not-erased question's yes runs acknowledged; another row's question, a run under way, or
    /// another cloud connected does nothing.
    func testWhatAPressDoes_US25_AC36() {
        XCTAssertEqual(Ask.step(.idle, connected: p, for: to), .ask)
        XCTAssertEqual(Ask.step(.idle, connected: p, for: .disconnect), .ask)
        XCTAssertEqual(Ask.step(.checking(p, for: to), connected: p, for: to), .nothing, "a second tap starts no second ask")
        XCTAssertEqual(Ask.step(.confirm(p, for: to), connected: p, for: to), .run(acknowledging: false))
        XCTAssertEqual(Ask.step(.notErased(p, for: to), connected: p, for: to), .run(acknowledging: true))
        XCTAssertEqual(Ask.step(.confirm(p), connected: p, for: .disconnect), .run(acknowledging: false))
        XCTAssertEqual(Ask.step(.notErased(p), connected: p, for: .disconnect), .run(acknowledging: true))
        XCTAssertEqual(Ask.step(.notErased(p), connected: p, for: to), .nothing, "Disconnect's question is not the switch's")
        XCTAssertEqual(Ask.step(.notErased(p, for: to), connected: p, for: .disconnect), .nothing)
        XCTAssertEqual(Ask.step(.closing(p, for: to), connected: p, for: to), .nothing)
        XCTAssertEqual(Ask.step(.notErased(p, for: to), connected: q, for: to), .nothing)
        XCTAssertEqual(Ask.step(.idle, connected: nil, for: to), .nothing)
        // The step agrees with the transition: a run is exactly what `confirmed` does.
        XCTAssertEqual(Ask.transition(.confirm(p, for: to), .confirmed), .closing(p, for: to))
    }

    /// The switch's yes, in the pure layer: from the confirm not acknowledged, from the question
    /// acknowledged, both keeping the switch's purpose; nothing from any other state.
    func testTheSwitchPressSaysWhetherItIsAcknowledged_US25_AC36() {
        XCTAssertEqual(Ask.press(.confirm(p, for: to))?.next, .closing(p, for: to))
        XCTAssertEqual(Ask.press(.confirm(p, for: to))?.acknowledging, false)
        XCTAssertEqual(Ask.press(.notErased(p, for: to))?.next, .closing(p, for: to))
        XCTAssertEqual(Ask.press(.notErased(p, for: to))?.acknowledging, true)
        for state in [Ask.idle, .checking(p, for: to), .closing(p, for: to)] { XCTAssertNil(Ask.press(state), "\(state)") }
    }

    /// The row the screen scrolls to: the one showing a question, Disconnect's or a switch's.
    func testTheQuestionNamesItsRow_US25_AC36() {
        XCTAssertEqual(Ask.confirm(p, for: to).question, to)
        XCTAssertEqual(Ask.notErased(p, for: to).question, to)
        XCTAssertEqual(Ask.confirm(p).question, .disconnect)
        XCTAssertEqual(Ask.notErased(p).question, .disconnect)
        for state in [Ask.idle, .checking(p, for: to), .closing(p, for: to), .checking(p), .closing(p)] { XCTAssertNil(state.question, "\(state)") }
    }

    // MARK: The row, drawn

    /// A rendering aid for the owner's look, not a behaviour test: it draws `SwitchCloudRow` at rest,
    /// on the confirm and on the question, at an iPhone width (393 points, scale 3) on the grouped
    /// background, light and dark, and the two questions at the largest accessibility size; writes
    /// PNGs to the temporary directory and prints their paths. It asserts only that each was drawn.
    func testDrawTheSwitchRow_US25_AC36() async throws {
        let sync = try await open([])
        let out = FileManager.default.temporaryDirectory.appending(path: "switch-row")
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        let states: [(String, Ask)] = [("idle", .idle), ("checking", .checking(p, for: to)), ("confirm", .confirm(p, for: to)), ("notErased", .notErased(p, for: to))]
        var shots: [(String, Ask, ColorScheme, DynamicTypeSize)] = []
        for (name, state) in states {
            shots.append(("\(name)-light", state, .light, .large))
            shots.append(("\(name)-dark", state, .dark, .large))
        }
        for (name, state) in states where name == "confirm" || name == "notErased" {
            shots.append(("\(name)-light-ax5", state, .light, .accessibility5))
            shots.append(("\(name)-dark-ax5", state, .dark, .accessibility5))
        }
        for (name, state, scheme, size) in shots {
            let row = SwitchCloudRow(sync: sync, provider: q, authenticate: noSignIn, message: .constant(nil), shared: .constant(state))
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
            XCTAssertGreaterThan(image.size.height, 0, name)
            let url = out.appending(path: "\(name).png")
            try XCTUnwrap(image.pngData(), name).write(to: url)
            print("RENDERED \(url.path(percentEncoded: false))")
        }
    }

    // MARK: Words

    func testTheQuestionIsTheApprovedSentence_US25_AC36() {
        XCTAssertEqual(EraseText.notErasedSwitch(.dropbox), "Your record in Dropbox was not erased. Switch anyway?")
        XCTAssertEqual(EraseText.notErasedSwitch(.googleDrive), "Your record in Google Drive was not erased. Switch anyway?")
    }
}
