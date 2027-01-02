import XCTest
@testable import HealthRoadmap

/// US-25 AC87: once a connection here has finished, a new one checks that the account holds the same record.
@MainActor
final class CloudOtherRecordTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    private let sentence = "This account already has a different record. Nothing was changed. To use that record, export this one first if you want to keep it, then delete this app and install it again."

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Cloud Other Record \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        for provider in CloudProvider.allCases { tokens.delete(provider) }
        try? FileManager.default.removeItem(at: folder)
    }

    private func app(engine: HealthEngine? = nil) throws -> (store: RecordStore, sync: CloudSync) {
        let engine = try engine ?? HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        return (store, CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session())))
    }

    private func text(_ name: String) -> String? {
        try? String(contentsOf: folder.appending(path: name), encoding: .utf8)
    }

    /// Every file the app keeps, by name.
    private func files() throws -> [String: Data] {
        let found = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isRegularFileKey])
            .filter { try $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true }
        return try Dictionary(uniqueKeysWithValues: found.map { ($0.lastPathComponent, try Data(contentsOf: $0)) })
    }

    /// A phone whose finished connection has ended, holding its own row of 2 October.
    private func disconnectedPhone(engine: HealthEngine? = nil) async throws -> (store: RecordStore, sync: CloudSync) {
        do {
            let (store, sync) = try app()
            await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02")))
            try await sync.connect(.dropbox, authenticate: signIn())
            XCTAssertTrue(sync.recordOpen)
            let copied = await sync.disconnect()
            XCTAssertTrue(copied)
            XCTAssertEqual(text("sync-history"), "dropbox")
        }
        return try app(engine: engine)
    }

    private func otherAccount() throws {
        dropbox.tokenAccount = "dbid:B"
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
    }

    private func assertRefused(_ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) async {
        do {
            try await sync.connect(.dropbox, authenticate: signIn())
            XCTFail("a different record is refused", file: file, line: line)
        } catch {
            XCTAssertEqual(error.localizedDescription, sentence, file: file, line: line)
        }
    }

    private func assertNotConnected(_ store: RecordStore, _ sync: CloudSync, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertNil(sync.provider, file: file, line: line)
        XCTAssertEqual(sync.status, .onPhone, file: file, line: line)
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-02"], file: file, line: line)
        for name in ["sync-provider", "sync-account", "sync-first-connect", "sync-pending"] { XCTAssertNil(text(name), name, file: file, line: line) }
        XCTAssertNil(tokens.load(.dropbox), file: file, line: line)
    }

    func testARefusalChangesNeitherRecordAndEndsNotConnected_US25_AC87() async throws {
        let (store, sync) = try await disconnectedPhone()
        try otherAccount()
        for name in ["chat-history.json", "apple-health.json"] { try Data("kept".utf8).write(to: folder.appending(path: name)) }
        let (before, cloud, uploads, health) = (try files(), dropbox.file?.text, dropbox.uploads, dropbox.healthRequests)
        await assertRefused(sync)
        assertNotConnected(store, sync)
        XCTAssertEqual(try files(), before, "every file on the phone, its chats and Apple Health included")
        XCTAssertEqual(dropbox.file?.text, cloud)
        XCTAssertEqual(dropbox.uploads, uploads)
        XCTAssertEqual(dropbox.healthRequests, health)

        let next = try app()
        await next.sync.start()
        assertNotConnected(next.store, next.sync)
        await XCTAssertSaved(await next.store.apply(.add(metric: "weight", value: 78, day: "2026-10-03")))
        XCTAssertEqual(dropbox.file?.text, cloud)
        XCTAssertNil(text("sync-pending"), "an edit on the phone alone owes no cloud anything")
    }

    func testAnAccountWithTheSameRecordConnectsAsBefore_US25_AC87() async throws {
        let (store, sync) = try await disconnectedPhone()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 78, day: "2026-10-03")))
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertTrue(sync.recordOpen)
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-02", "2026-10-03"])
    }

    func testAnEmptyAccountTakesTheRecordWithNoQuestion_US25_AC87() async throws {
        let (_, sync) = try await disconnectedPhone()
        dropbox.tokenAccount = "dbid:B"
        dropbox.file = nil
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertTrue(sync.recordOpen)
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-02"])
    }

    func testAPhoneNeverConnectedJoinsAsBefore_US25_AC87() async throws {
        let (store, sync) = try app()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02")))
        try otherAccount()
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertTrue(sync.recordOpen)
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-01", "2026-10-02"])
    }

    func testAnEditMadeDuringARefusedOpenStaysOnThePhone_US25_AC87() async throws {
        let (store, sync) = try await disconnectedPhone()
        try otherAccount()
        let cloud = dropbox.file?.text
        let (gate, reached) = (StubHTTP.Gate(), expectation(description: "the record is being read"))
        dropbox.downloadGate = gate
        dropbox.onDownload = { [dropbox] in dropbox?.onDownload = nil; reached.fulfill() }
        let connecting = Task { await assertRefused(sync) }
        await fulfillment(of: [reached], timeout: 10)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 78, day: "2026-10-03")))
        XCTAssertNotNil(text("sync-pending"))
        gate.open()
        await connecting.value
        XCTAssertNil(text("sync-pending"))
        XCTAssertNil(sync.provider)
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-02", "2026-10-03"])
        XCTAssertEqual(dropbox.file?.text, cloud)
    }

    /// A connect whose first open got no answer, so the next open is still the first.
    private func unansweredConnect() async throws -> (store: RecordStore, sync: CloudSync) {
        let parts = try await disconnectedPhone()
        try otherAccount()
        dropbox.online = false
        try await parts.sync.connect(.dropbox, authenticate: signIn())
        XCTAssertEqual(parts.sync.status, .problem(SyncProblem(kind: .unreachable)))
        XCTAssertEqual(text("sync-first-connect"), "dropbox")
        dropbox.online = true
        return parts
    }

    /// Refused once, then nothing asks the cloud again.
    private func assertRefusedOnce(_ store: RecordStore, _ sync: CloudSync, line: UInt = #line, _ open: () async -> Void) async {
        let (fake, cloud) = (dropbox!, dropbox.file?.text)
        nonisolated(unsafe) var requests = 0
        StubHTTP.handler = { requests += 1; return fake.answer($0) }
        await open()
        assertNotConnected(store, sync, line: line)
        XCTAssertGreaterThan(requests, 0, line: line)
        let asked = requests
        await sync.foreground()
        await sync.syncNow()
        await sync.online()
        XCTAssertEqual(requests, asked, "no open is tried again", line: line)
        XCTAssertEqual(dropbox.file?.text, cloud, line: line)
    }

    func testARefusalAtARelaunchEndsNotConnected_US25_AC87() async throws {
        _ = try await unansweredConnect()
        let (store, sync) = try app()
        await assertRefusedOnce(store, sync) { await sync.start() }
    }

    func testARefusalAtAReturnToTheAppEndsNotConnected_US25_AC87() async throws {
        let (store, sync) = try await unansweredConnect()
        await assertRefusedOnce(store, sync) { await sync.foreground() }
    }

    /// The provider file is what a relaunch reads, so the connection stays, closed, and is checked again.
    func testARefusalWhoseProviderFileStaysIsCheckedAgain_US25_AC87() async throws {
        let (store, sync) = try await unansweredConnect()
        let path = folder.appending(path: "sync-provider").path(percentEncoded: false)
        try FileManager.default.setAttributes([.immutable: true], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.immutable: false], ofItemAtPath: path) }
        let cloud = dropbox.file?.text
        await sync.foreground()
        XCTAssertEqual(sync.provider, .dropbox)
        guard case .problem(let problem) = sync.status else { return XCTFail("closed with its problem: \(sync.status)") }
        XCTAssertEqual(problem.words(.dropbox), sentence)
        XCTAssertEqual(text("sync-first-connect"), "dropbox")
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-02"])
        try FileManager.default.setAttributes([.immutable: false], ofItemAtPath: path)
        await sync.foreground()
        assertNotConnected(store, sync)
        XCTAssertEqual(dropbox.file?.text, cloud)
    }

    /// The first open's refusal, held back until the engine is called again.
    private func lateRefusal() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let late = """
            HealthEngine = (function (e) {
              var o = Object.assign({}, e), refuse = null, opens = 0;
              var release = function () { if (refuse) refuse({ kind: 'cloud', ok: false, reason: 'different-record', message: 'late' }); refuse = null; };
              o.cloudOpen = function () {
                if (++opens === 1) return new Promise(function (done) { refuse = done; });
                release();
                return e.cloudOpen.apply(e, arguments);
              };
              o.cloudClose = function (copyDown) { release(); return e.cloudClose(copyDown); };
              return o;
            })(HealthEngine);
            """
        return try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + late, sourceURL: nil, session: StubHTTP.session())
    }

    private func opening(_ sync: CloudSync) async throws -> Task<Void, Error> {
        let authenticate = signIn()
        let connecting = Task { try await sync.connect(.dropbox, authenticate: authenticate) }
        while text("sync-provider") == nil { try await Task.sleep(for: .milliseconds(5)) }
        return connecting
    }

    func testALateRefusalAfterASecondSignInRemovesNothing_US25_AC87() async throws {
        let (_, sync) = try await disconnectedPhone(engine: try lateRefusal())
        let first = try await opening(sync)
        try await sync.connect(.dropbox, authenticate: signIn())
        try await first.value
        XCTAssertTrue(sync.recordOpen)
        XCTAssertEqual(text("sync-provider"), "dropbox")
        XCTAssertNotNil(text("sync-account"))
        XCTAssertNotNil(tokens.load(.dropbox))
    }

    func testALateRefusalAfterADisconnectSaysNothing_US25_AC87() async throws {
        let (store, sync) = try await disconnectedPhone(engine: try lateRefusal())
        let first = try await opening(sync)
        await sync.disconnect()
        try await first.value
        assertNotConnected(store, sync)
    }
}
