import XCTest
@testable import HealthRoadmap

/// US-25 AC89: an engine and its record store, cloud and tokens, frozen and then retired. Nothing in the app does either yet.
@MainActor
final class EngineRetireTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Engine Retire \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        StubHTTP.handler = { _ in .init(offline: true) }
    }

    override func tearDown() async throws {
        for provider in CloudProvider.allCases { tokens.delete(provider) }
        try? FileManager.default.removeItem(at: folder)
    }

    private var record: URL { RecordStore.file(in: folder) }

    private func attached() async throws -> HealthEngine {
        let engine = try HealthEngine(session: StubHTTP.session())
        let phone = PhoneFiles(record: record, pending: nil)
        try await engine.perform { $0.attach(nil, phone: phone) }
        return engine
    }

    private func retire(_ engine: HealthEngine) async {
        engine.gate.freeze()
        let retired = await engine.retire()
        XCTAssertTrue(retired)
    }

    private func refused(_ what: String, _ call: () async throws -> Void) async {
        do {
            try await call()
            XCTFail("\(what) was let in")
        } catch {
            XCTAssertTrue(error is PartsGate.Closed, "\(what): \(error)")
        }
    }

    func testARetiredEngineRefusesEveryWayIn_US25_AC89() async throws {
        let engine = try await attached()
        let json = try await engine.newRecord(now: .now, deviceId: "test")
        let file = record
        await retire(engine)

        await refused("a door") { _ = try await engine.newRecord(now: .now, deviceId: "test") }
        await refused("an optional door") { _ = try await engine.cloudOnline() }
        await refused("a door that answers a promise") { _ = try await engine.cloudFlush() }
        await refused("an optional door that answers a promise") { _ = try await engine.eraseHeld() }
        await refused("perform") { try await engine.perform { _ in try RecordStore.write("{}", to: file) } }
        await refused("evaluate") { try await engine.retiredEvaluate() }
        await refused("a phone write") { _ = try await engine.drawAndWrite(json, units: "{}", to: file, marking: nil, deviceId: "test") }
        engine.enqueue { _ in try? RecordStore.write("{}", to: file) }
        _ = await engine.onMainThread()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path(percentEncoded: false)), "nothing was written")
    }

    func testAnOldTimerLeavesThePhonesBytes_US25_AC89() async throws {
        let engine = try await attached()
        try RecordStore.write("before", to: record)
        _ = try await engine.settleScript("__native.setTimer(150, () => __native.phoneWrite('from the old engine')); ''")
        await retire(engine)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(try String(contentsOf: record, encoding: .utf8), "before")
    }

    func testAnOldRequestsAnswerLeavesThePhonesBytes_US25_AC89() async throws {
        let engine = try HealthEngine(session: StubHTTP.session())
        let (phone, port) = (PhoneFiles(record: record, pending: nil), HeldTokens())
        try await engine.perform { $0.attach(port, phone: phone) }
        try RecordStore.write("before", to: record)
        _ = try await engine.settleScript("__native.accessToken('dropbox', false, () => __native.phoneWrite('from the old engine')); ''")
        await port.hold.waitForPause()
        await retire(engine)
        port.hold.release()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(try String(contentsOf: record, encoding: .utf8), "before")
        try await port.answered()
    }

    func testWhoeverWaitsOnADoorGetsAnErrorAtRetirement_US25_AC89() async throws {
        let engine = try await attached()
        let waiting = Task { try await engine.settleScript("new Promise(() => {})") }
        try await Task.sleep(for: .milliseconds(100))
        await retire(engine)
        await refused("a door whose promise never answers") { _ = try await waiting.value }
    }

    func testAnEditAskedForBeforeAFreezeLandsAndOneAfterItIsRefused_US25_AC89() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let held = DispatchSemaphore(value: 0)
        engine.enqueue { _ in held.wait() }
        let before = Task { await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")) }
        await until { !engine.gate.idle }
        engine.gate.freeze()
        let after = Task { await store.apply(.add(metric: "weight", value: 81, day: "2026-10-21")) }
        let early = await engine.gate.drained(by: .now + .milliseconds(60))
        XCTAssertFalse(early, "the first edit is still being saved")
        held.signal()

        let (landed, late) = (await before.value, await after.value)
        XCTAssertEqual(landed, .saved())
        XCTAssertEqual(late, .refused(message: "Something went wrong inside the app.", existingId: nil))
        let onDisk = try String(contentsOf: record, encoding: .utf8)
        XCTAssertEqual(activeDays(onDisk), ["2026-10-20"])
        XCTAssertEqual(store.recordJSON, onDisk)

        engine.gate.lift()
        let lifted = await store.apply(.add(metric: "weight", value: 82, day: "2026-10-22"))
        XCTAssertEqual(lifted, .saved(), "a freeze that is lifted leaves the parts working")
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-20", "2026-10-22"])
    }

    func testARecordTheSessionTakesInDuringAFreezeIsShown_US25_AC89() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let cloud = String(decoding: try JSONSerialization.data(withJSONObject: record(days: ["2026-10-19"], device: "web")), as: UTF8.self)
        engine.gate.freeze()
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 1, order: 1)).value
        XCTAssertEqual(activeDays(store.recordJSON), ["2026-10-19"])
    }

    func testAFreezeWaitsForATokenRefreshToSaveItsTokens_US25_AC89() async throws {
        try tokens.save(OAuthTokens(accessToken: "old", refreshToken: "r1", expiresAt: .distantPast), for: .dropbox)
        let answer = StubHTTP.Gate()
        StubHTTP.handler = { _ in .init(body: Data(#"{"access_token":"new","refresh_token":"r2","expires_in":14400}"#.utf8), gate: answer) }
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let refresh = Task { await sync.accessToken(provider: "dropbox", force: false) }
        await until { !engine.gate.idle }
        engine.gate.freeze()
        var retired = await engine.retire()
        XCTAssertFalse(retired, "the refresh has yet to save")
        answer.open()
        let drained = await engine.gate.drained(by: .now + .seconds(5))
        XCTAssertTrue(drained)
        XCTAssertEqual(tokens.load(.dropbox)?.refreshToken, "r2", "saved before anything retires")
        guard case .token("new") = await refresh.value else { return XCTFail("the refresh answered no token") }

        retired = await engine.retire()
        XCTAssertTrue(retired)
        guard case .failed = await sync.accessToken(provider: "dropbox", force: true) else { return XCTFail("a retired cloud gave a token") }
    }

    func testASignInAfterAFreezeNeverStartsAndLeavesNoFile_US25_AC89() async throws {
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        engine.gate.freeze()
        await refused("a sign-in") {
            try await sync.connect(.dropbox) { _, _ in
                XCTFail("the sign-in sheet opened")
                throw CancellationError()
            }
        }
        XCTAssertEqual(sync.status, .onPhone)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "sync-provider").path(percentEncoded: false)))
    }

    private func until(_ done: () -> Bool) async {
        for _ in 0..<500 where !done() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(done())
    }
}

@MainActor
private final class HeldTokens: CloudPort {
    let hold = ClinicalHold()
    private var done = false

    func accessToken(provider: String, force: Bool) async -> TokenAnswer {
        await hold.pause()
        done = true
        return .token("late")
    }

    func notify(_ news: HealthEngine.CloudNews, session: Int) {}

    func answered() async throws { XCTAssertTrue(done, "the token did come back") }
}

private extension HealthEngine {
    func retiredEvaluate() throws { _ = try evaluate("1") }
}
