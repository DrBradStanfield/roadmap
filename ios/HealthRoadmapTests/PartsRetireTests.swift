import UserNotifications
import XCTest
@testable import HealthRoadmap

/// US-25 AC90: the parts that write or listen on their own, once their engine is frozen or retired. Nothing in the app does either yet.
@MainActor
final class PartsRetireTests: XCTestCase {
    private var folder: URL!
    private var suite: String!
    private var defaults: UserDefaults!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Parts Retire \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "PartsRetireTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }

    private func retire(_ engine: HealthEngine) async {
        engine.gate.freeze()
        let drained = await engine.gate.drained(by: .now + .seconds(5))
        XCTAssertTrue(drained)
        let retired = await engine.retire()
        XCTAssertTrue(retired)
    }

    private func exchange(_ id: String) -> ChatExchange {
        ChatExchange(conversationId: id, isNew: true, userText: "Q", assistantText: "A", isFallback: false)
    }

    func testAnOldChatStoreLeavesTheFile_US25_AC90() async throws {
        let engine = try HealthEngine()
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "test")
        let saved = await chat.record(exchange("c1"), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(saved, .written)
        let file = folder.appending(path: ChatHistoryStore.fileName)
        let before = try Data(contentsOf: file)
        await retire(engine)

        let late = await chat.record(exchange("c2"), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(late, .failed)
        await chat.delete("c1").value
        let due = await chat.followErase(source: "dropbox", copiedFrom: nil, epoch: 9, open: true)
        XCTAssertEqual(due, ChatErase.none)
        XCTAssertEqual(try Data(contentsOf: file), before)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: ChatHistoryStore.countName).path(percentEncoded: false)))
        XCTAssertEqual(chat.conversations.map(\.id), ["c1"], "a refused delete changes no row")
    }

    func testAChatDeleteAskedForBeforeAFreezeLands_US25_AC90() async throws {
        let engine = try HealthEngine()
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "test")
        await chat.record(exchange("c1"), askedAt: ChatHistoryStore.erasures)
        let deleting = chat.delete("c1")
        engine.gate.freeze()
        await deleting.value
        XCTAssertTrue(engine.gate.idle)
        engine.gate.lift()
        let relaunched = ChatHistoryStore(engine: engine, folder: folder, deviceId: "test")
        await relaunched.refresh()
        XCTAssertEqual(relaunched.conversations, [], "gone from the file, not only from the list")
    }

    func testAnOldSchedulersRefreshLeavesPendingReminders_US25_AC90() async throws {
        let center = FakeNotificationCenter()
        let gate = PartsGate()
        var day = "2027-01-15"
        let scheduler = ReminderScheduler(center: center, folder: folder, erasures: { 0 }, gate: gate) { _ in
            PhoneReminders(eraseEpoch: 0, upcoming: [], notifications: [.init(id: "reminder.\(day)", fireDay: day, categories: [], hour: 9)])
        }
        let on = await scheduler.optIn()
        XCTAssertTrue(on)
        gate.freeze()
        XCTAssertTrue(gate.retire())

        day = "2027-06-01"
        await scheduler.refresh()
        await scheduler.optOut()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-01-15"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    private func healthParts(_ client: FakeHealthStore, deliveries: HealthDeliveries = HealthDeliveries(), in name: String = "phone") throws -> (store: RecordStore, engine: HealthEngine, sync: AppleHealthSync) {
        let folder = folder.appending(path: name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        return (store, engine, AppleHealthSync(store: store, engine: engine, client: client, memory: memory, deliveries: deliveries) {})
    }

    // Erase stops the observers registered at launch, so the reconnect registers them from one instance.
    func testADeliveryAfterEraseReconnectAndRelaunchReachesTheNewSync_US25_AC90() async throws {
        let client = FakeHealthStore()
        let deliveries = HealthDeliveries()
        let old = try healthParts(client, deliveries: deliveries, in: "old")
        deliveries.current = { old.sync }
        await old.sync.connect()
        _ = await old.sync.erased(wasConnected: true)
        XCTAssertNil(client.onChange, "the erase stopped them")
        await old.sync.connect()
        await old.sync.refresh()
        await retire(old.engine)

        let new = try healthParts(client, deliveries: deliveries, in: "new")
        deliveries.current = { new.sync }
        client.pending[.weight] = [HealthSample(id: UUID(), metric: "weight", value: 80, at: Date(timeIntervalSince1970: 1_792_000_000), timeZone: .gmt)]
        await client.onChange?()
        XCTAssertTrue(new.store.recordJSON.contains("apple_health"), "the new record took the delivery")
        XCTAssertFalse(old.store.recordJSON.contains("apple_health"))
    }

    func testARetiredHealthSyncReadsNothingAndHearsNoUnlock_US25_AC90() async throws {
        let client = FakeHealthStore()
        let parts = try healthParts(client)
        await parts.sync.connect()
        await parts.sync.refresh()
        await retire(parts.engine)
        memory.owe(1, for: "a")
        let (reads, deletes) = (client.reads, client.deleteAttempts)

        NotificationCenter.default.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
        await parts.sync.refresh()
        await parts.sync.foreground()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(client.reads, reads)
        XCTAssertEqual(client.deleteAttempts, deletes)
        XCTAssertEqual(memory.owed.ids, ["a": 1], "still owed, for the parts that follow")
    }

    func testAFreezeWaitsForADeleteAppleHealthHasBegun_US25_AC90() async throws {
        let client = FakeHealthStore()
        let parts = try healthParts(client)
        await parts.sync.connect()
        await parts.sync.refresh()
        client.saved = [HealthWrite(syncId: "a", version: 1, day: "2026-10-20", values: ["weight": 80])]
        memory.owe(1, for: "a")
        let hold = ClinicalHold()
        client.deleteHold = { await hold.pause() }
        NotificationCenter.default.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
        await hold.waitForPause()
        parts.engine.gate.freeze()
        let early = await parts.engine.retire()
        XCTAssertFalse(early, "Apple Health has yet to answer")
        client.deleteHold = nil
        hold.release()
        let drained = await parts.engine.gate.drained(by: .now + .seconds(5))
        XCTAssertTrue(drained)
        XCTAssertEqual(memory.owed.ids, [:], "the answer was kept, so no later launch deletes it again")
    }

    func testRetiredCardsHearNoUnlockNewDayOrZone_US25_AC90() {
        for name in [UIApplication.protectedDataDidBecomeAvailableNotification, .NSCalendarDayChanged, .NSSystemTimeZoneDidChange] {
            let gate = PartsGate()
            let old = LiveHealth(store: FakeLiveStore(due: false), gate: gate)
            let inUse = LiveHealth(store: FakeLiveStore(due: false))
            gate.freeze()
            XCTAssertTrue(gate.retire())
            NotificationCenter.default.post(name: name, object: nil)
            XCTAssertEqual(old.wakes, 0, name.rawValue)
            XCTAssertEqual(inUse.wakes, 1, name.rawValue)
        }
    }

    // Both imports share one permission. A tap made before a freeze carries it to its end.
    func testARecordsTapMadeBeforeAFreezeFinishes_US25_AC90() async throws {
        let client = FakeHealthStore()
        client.supportsHealthRecords = true
        let parts = try healthParts(client)
        let hold = ClinicalHold()
        client.requestHold = { await hold.pause() }
        let permission = parts.sync.permission(for: [.labs])
        parts.engine.gate.freeze()
        XCTAssertFalse(parts.engine.gate.idle, "counted from the tap")
        await hold.waitForPause()
        hold.release()
        _ = try await permission.value
        XCTAssertNotNil(memory.labResultsAsked, "the date Apple's sheet was shown is kept")
        XCTAssertTrue(parts.engine.gate.idle)
        do { _ = try await parts.sync.permission(for: [.labs]).value; XCTFail("asked while frozen") } catch {}
    }

    func testAnOldCardHistoryNeverWritesOrDeletesItsFiles_US25_AC90() async throws {
        let gate = PartsGate()
        let kept = folder.appending(path: "live.json")
        try Data("{}".utf8).write(to: kept)
        let live = LiveHealth(store: FakeLiveStore(due: false), kept: kept, gate: gate)
        gate.freeze()
        XCTAssertTrue(gate.retire())
        try Data("the new parts wrote this".utf8).write(to: kept)
        await live.refresh(force: true)
        await live.forget()
        XCTAssertEqual(try String(contentsOf: kept, encoding: .utf8), "the new parts wrote this")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false)), ["live.json"])
    }

    func testARetiredInboxListsNothingAndLeavesItsFile_US25_AC90() async throws {
        let kit = try InboxKit(record: ["schemaVersion": 5])
        defer { kit.cleanUp() }
        let app = try await kit.waiting(1)
        var listings = kit.cloud.listings
        await app.inbox.run(.open)
        XCTAssertGreaterThan(kit.cloud.listings, listings, "while open it asks the cloud")
        listings = kit.cloud.listings
        let before = try Data(contentsOf: kit.list)

        await retire(app.store.engine)
        kit.add(2)
        await app.inbox.run(.open)
        XCTAssertEqual(kit.cloud.listings, listings)
        XCTAssertEqual(try Data(contentsOf: kit.list), before)
    }
}
