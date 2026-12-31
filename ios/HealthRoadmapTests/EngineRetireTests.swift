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

    /// Counts calls of `late()` in this engine's JavaScript, which a retired engine must never run.
    private func countingLateCalls(_ engine: HealthEngine) async throws -> Counter {
        let late = Counter()
        try await engine.perform { engine in
            let call: @convention(block) () -> Void = { late.add() }
            try engine.evaluate("(() => 0)").context.setObject(call, forKeyedSubscript: "late" as NSString)
        }
        _ = try await engine.settleScript("late(); ''")
        XCTAssertEqual(late.count, 1, "a call shows")
        return late
    }

    func testAnOldTimerNeverRuns_US25_AC89() async throws {
        let engine = try await attached()
        let late = try await countingLateCalls(engine)
        try RecordStore.write("before", to: record)
        _ = try await engine.settleScript("__native.setTimer(150, () => { late(); __native.phoneWrite('from the old engine') }); ''")
        await retire(engine)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(late.count, 1)
        XCTAssertEqual(try String(contentsOf: record, encoding: .utf8), "before")
    }

    func testAnOldTokenNeverReachesJavaScript_US25_AC89() async throws {
        let engine = try HealthEngine(session: StubHTTP.session())
        let port = HeldTokens()
        try await engine.perform { $0.attach(port, phone: PhoneFiles(record: nil, pending: nil)) }
        let late = try await countingLateCalls(engine)
        _ = try await engine.settleScript("__native.accessToken('dropbox', false, () => late()); ''")
        await port.hold?.waitForPause()
        await retire(engine)
        port.hold?.release()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(port.answered, "the token did come back")
        XCTAssertEqual(late.count, 1)
    }

    // The answer lands behind the retirement on the engine's queue, too late for a cancel.
    func testAnOldHTTPAnswerNeverReachesJavaScript_US25_AC89() async throws {
        let (answer, asked) = (StubHTTP.Gate(), Counter())
        StubHTTP.handler = { _ in asked.add(); return .init(body: Data("ok".utf8), gate: answer) }
        let engine = try HealthEngine(session: StubHTTP.session())
        let port = HeldTokens(held: false)
        try await engine.perform { $0.attach(port, phone: PhoneFiles(record: nil, pending: nil)) }
        let late = try await countingLateCalls(engine)
        _ = try await engine.settleScript("""
            __native.http('POST', 'https://content.dropboxapi.com/2/files/download', '{"Authorization":"Bearer native-token:dropbox"}', null, () => late()); ''
            """)
        await until { asked.count == 1 }
        let held = DispatchSemaphore(value: 0)
        engine.enqueue { _ in held.wait() }
        engine.gate.freeze()
        let retiring = Task { await engine.retire() }
        try await Task.sleep(for: .milliseconds(100))
        answer.open()
        try await Task.sleep(for: .milliseconds(200))
        held.signal()
        let retired = await retiring.value
        XCTAssertTrue(retired)
        _ = await engine.onMainThread()
        XCTAssertEqual(late.count, 1)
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

private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    var count: Int { lock.withLock { calls } }
    func add() { lock.withLock { calls += 1 } }
}

@MainActor
private final class HeldTokens: CloudPort {
    let hold: ClinicalHold?
    private(set) var answered = false

    init(held: Bool = true) { hold = held ? ClinicalHold() : nil }

    func accessToken(provider: String, force: Bool) async -> TokenAnswer {
        await hold?.pause()
        answered = true
        return .token("late")
    }

    func notify(_ news: HealthEngine.CloudNews, session: Int) {}
}

private extension HealthEngine {
    func retiredEvaluate() throws { _ = try evaluate("1") }
}
