import XCTest
@testable import HealthRoadmap

/// US-25 AC85: a first connect stays first until its record has opened, across a restart. Each relaunch is a new
/// engine, store and CloudSync on the same files, while the app it replaces waits on an answer that never comes.
@MainActor
final class CloudFirstConnectTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Cloud First Connect \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        dropbox = CloudSyncTests.FakeDropbox()
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        answer()
    }

    override func tearDown() async throws {
        for provider in CloudProvider.allCases { tokens.delete(provider) }
        try? FileManager.default.removeItem(at: folder)
    }

    private func answer() {
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    private func app() throws -> (store: RecordStore, sync: CloudSync) {
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        return (store, CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session())))
    }

    private func text(_ name: String) -> String? {
        try? String(contentsOf: folder.appending(path: name), encoding: .utf8)
    }

    /// Whether the open that `run` starts was a first connect, read as its first download begins.
    private func opensFirst(_ sync: CloudSync, _ run: () async throws -> Void) async rethrows -> Bool? {
        var first: Bool?
        dropbox.onDownload = { if first == nil, case .opening(let now) = sync.connection { first = now.firstConnect } }
        try await run()
        dropbox.onDownload = nil
        return first
    }

    /// A phone with one typed row connects, and stops at the first record download once `uploads` have landed.
    private func connectCutShort(afterUploads uploads: Int) async throws {
        let (store, sync) = try app()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02")))
        let fake = dropbox!, reached = XCTestExpectation(description: "the download that never answers")
        StubHTTP.handler = { request in
            guard fake.uploads >= uploads, request.url.path.hasSuffix("/files/download") else { return fake.answer(request) }
            reached.fulfill()
            return .init(hang: true)
        }
        Task { try? await sync.connect(.dropbox, authenticate: signIn()) }
        let arrived = await XCTWaiter().fulfillment(of: [reached], timeout: 10)
        XCTAssertEqual(arrived, .completed)
        XCTAssertEqual(fake.uploads, uploads)
        XCTAssertEqual(text("sync-provider"), "dropbox", "the sign-in is kept")
        XCTAssertFalse(sync.recordOpen)
        answer()
    }

    private func assertBothRows(_ store: RecordStore, _ sync: CloudSync, line: UInt = #line) {
        XCTAssertTrue(sync.recordOpen, line: line)
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-01", "2026-10-02"], "the opened record", line: line)
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-01", "2026-10-02"], "the cloud", line: line)
    }

    private func assertARelaunchIsNotFirst(line: UInt = #line) async throws {
        let (store, sync) = try app()
        let first = await opensFirst(sync) { await sync.start() }
        XCTAssertEqual(first, false, "a finished connection", line: line)
        assertBothRows(store, sync, line: line)
    }

    func testARelaunchBeforeTheLiftOpensAsAFirstConnect_US25_AC85() async throws {
        try await connectCutShort(afterUploads: 0)
        XCTAssertNil(text("sync-pending"))
        let (store, sync) = try app()
        let first = await opensFirst(sync) { await sync.start() }
        XCTAssertEqual(first, true)
        assertBothRows(store, sync)
        try await assertARelaunchIsNotFirst()
    }

    func testARelaunchAfterTheLiftLandedChangesNothing_US25_AC85() async throws {
        try await connectCutShort(afterUploads: 1)
        let lifted = dropbox.record
        let (store, sync) = try app()
        let first = await opensFirst(sync) { await sync.start() }
        XCTAssertEqual(first, true)
        assertBothRows(store, sync)
        let rows = { (record: [String: Any]) in (record["measurements"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }.sorted() }
        XCTAssertEqual(rows(dropbox.record), rows(lifted), "no row twice")
        let epoch = { (record: [String: Any]) in (record["meta"] as? [String: Any])?["eraseEpoch"] as? Int }
        XCTAssertEqual(epoch(dropbox.record), epoch(lifted))
        try await assertARelaunchIsNotFirst()
    }

    func testAFailedFirstOpenIsTriedAgainAsFirst_US25_AC85() async throws {
        let (store, sync) = try app()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02")))
        dropbox.online = false
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertEqual(sync.status, .problem(SyncProblem(kind: .unreachable)))
        let relaunched = try app()
        await relaunched.sync.start()
        XCTAssertEqual(relaunched.sync.status, .problem(SyncProblem(kind: .unreachable)))
        dropbox.online = true
        let first = await opensFirst(relaunched.sync) { await relaunched.sync.foreground() }
        XCTAssertEqual(first, true, "in the same run, after a relaunch whose open failed too")
        assertBothRows(relaunched.store, relaunched.sync)
        try await assertARelaunchIsNotFirst()
    }

    func testDisconnectAndASwitchEndAnUnfinishedFirstConnect_US25_AC85() async throws {
        let (store, sync) = try app()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02")))
        dropbox.online = false
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertEqual(text("sync-first-connect"), "dropbox")
        await sync.disconnect()
        XCTAssertNil(text("sync-first-connect"), "Disconnect")
        try await sync.connect(.dropbox, authenticate: signIn())
        let fake = dropbox!
        StubHTTP.handler = { request in
            switch (request.url.host, request.url.path) {
            case ("oauth2.googleapis.com", "/token"):
                .init(body: Data(#"{"access_token":"token-g","refresh_token":"r-g","expires_in":3600,"scope":"\#(CloudProvider.driveFileScope)"}"#.utf8))
            case ("www.googleapis.com", "/drive/v3/about"): .init(body: Data(#"{"user":{"permissionId":"test-account-b"}}"#.utf8))
            default: fake.answer(request)
            }
        }
        let drive = heldSignIn()
        drive.release()
        _ = try await sync.switchTo(.googleDrive, authenticate: drive.authenticate)
        XCTAssertEqual(sync.provider, .googleDrive)
        XCTAssertEqual(text("sync-first-connect"), "google-drive", "the new cloud's own")
        await sync.disconnect()
        answer()
        dropbox.online = true
        let first = try await opensFirst(sync) { try await sync.connect(.dropbox, authenticate: signIn()) }
        XCTAssertEqual(first, true)
        assertBothRows(store, sync)
        XCTAssertNil(text("sync-first-connect"))
        try await assertARelaunchIsNotFirst()
    }

    /// Another cloud's leftover does not make this one first, and a launch with no cloud removes it.
    func testALeftoverMakesNoOtherConnectionFirst_US25_AC85() async throws {
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        try Data("google-drive".utf8).write(to: folder.appending(path: "sync-first-connect"))
        let (_, sync) = try app()
        let first = await opensFirst(sync) { await sync.start() }
        XCTAssertEqual(first, false)
        XCTAssertTrue(sync.recordOpen)
        try FileManager.default.removeItem(at: folder.appending(path: "sync-provider"))
        _ = try app()
        XCTAssertNil(text("sync-first-connect"))
    }
}
