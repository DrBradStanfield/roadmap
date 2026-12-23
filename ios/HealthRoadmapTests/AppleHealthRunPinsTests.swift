import XCTest
@testable import HealthRoadmap

@MainActor
final class AppleHealthRunPinsTests: XCTestCase {
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Apple Health Run Pins \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "AppleHealthRunPinsTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    func testALockedPassAfterAnEraseDisconnectShowsNotConnected_US72_AC10_D1() async throws {
        try await assertNotConnected(afterAPassThat: HealthStoreError.locked)
    }

    func testAFailedPassAfterAnEraseDisconnectShowsNotConnected_US72_AC10_D1() async throws {
        try await assertNotConnected(afterAPassThat: CocoaError(.validationNumberTooLarge))
    }

    func testAPhoneWithoutHealthStaysUnavailableAfterAnErase_US72_AC10_D3() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let health = FakeHealthStore()
        health.isAvailable = false
        // Connected on a phone with Health, then restored onto one without it.
        let memory = HealthSyncMemory(defaults: defaults)
        memory.connected = true
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        XCTAssertEqual(sync.status, .unavailable)

        _ = await sync.erased(wasConnected: sync.everConnected)
        await sync.refresh()

        XCTAssertEqual(sync.status, .unavailable, "the Apple Health section stays hidden")
    }

    // After a failed Connect, the erase must still wait for the draining pass.
    // A reconnect queues behind it, never beside it.
    func testAFailedConnectDuringTheDrainKeepsThePassItsClaim_US72_AC10() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let health = FakeHealthStore()
        var reached = false, released = false
        health.saveHold = { [weak health] in
            health?.saveHold = nil
            reached = true
            while !released { await Task.yield() }
        }
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: HealthSyncMemory(defaults: defaults))
        let connecting = Task { await sync.connect() }
        while !reached { await Task.yield() }
        let erase = Task { await sync.erased(wasConnected: true) }
        while sync.run != .stopping { await Task.yield() }

        health.authorizationError = CocoaError(.userCancelled)
        await sync.connect()
        XCTAssertEqual(sync.run, .stopping, "the draining pass keeps its claim")
        XCTAssertTrue(sync.run.passing, "an erase's delete still waits for it")

        health.authorizationError = nil
        let reconnecting = Task { await sync.connect() }
        while sync.run != .running(queued: true) { await Task.yield() }
        released = true
        await connecting.value
        await reconnecting.value
        _ = await erase.value

        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
        XCTAssertTrue(sync.waiting.isEmpty, "every caller was let go")
    }

    // The old pass is already past the gate. The erase moved the generation, so it ends with .moved.
    func testAReconnectDuringTheDrainRunsItsQueuedPass_H27() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let health = FakeHealthStore()
        var reached = false, released = false
        health.saveHold = { [weak health] in
            health?.saveHold = nil
            reached = true
            while !released { await Task.yield() }
        }
        let memory = HealthSyncMemory(defaults: defaults)
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        let connecting = Task { await sync.connect() }
        while !reached { await Task.yield() }
        let readsBefore = health.sampleAnchors[.weight]?.count ?? 0

        let erase = Task { await sync.erased(wasConnected: true) }
        while sync.run != .stopping { await Task.yield() }
        XCTAssertFalse(memory.connected)

        let reconnecting = Task { await sync.connect() }
        while sync.run != .running(queued: true) { await Task.yield() }
        XCTAssertTrue(memory.connected, "the reconnect took")
        XCTAssertEqual(sync.status, .working)

        released = true
        await connecting.value
        await reconnecting.value
        _ = await erase.value

        guard case .idle(.upToDate) = sync.run else { return XCTFail("run \(sync.run)") }
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
        let reads = health.sampleAnchors[.weight] ?? []
        XCTAssertEqual(reads.count, readsBefore + 1, "the reconnect's own pass read Health")
        XCTAssertEqual(reads.last, .some(nil), "from the start, as after any erase")
        XCTAssertTrue(sync.waiting.isEmpty, "every caller was let go")

        // Sending gateClosed while running would drop the queued reconnect
        // and leave connected Health showing not connected.
        let (run, effect) = AppleHealthSync.Run.transition(.running(queued: true), .gateClosed)
        XCTAssertEqual(run, .disconnected)
        XCTAssertEqual(effect, .release)
    }

    private func assertNotConnected(afterAPassThat error: Error) async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let health = FakeHealthStore()
        var reached = false, released = false
        health.saveHold = { [weak health] in
            health?.saveHold = nil
            reached = true
            while !released { await Task.yield() }
            throw error
        }
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: HealthSyncMemory(defaults: defaults))
        let connecting = Task { await sync.connect() }
        while !reached { await Task.yield() }

        let erase = Task { await sync.erased(wasConnected: true) }
        while sync.status != .notConnected { await Task.yield() }
        released = true
        await connecting.value
        _ = await erase.value

        XCTAssertTrue(health.saved.isEmpty, "the held save never landed")
        XCTAssertEqual(sync.status, .notConnected, "the erase disconnect shows, not how the pass ended")
    }
}
