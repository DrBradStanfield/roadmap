import XCTest
@testable import HealthRoadmap

/// Once the store takes in an erase, every reader must see the erased record,
/// even when the engine cannot draw it.
@MainActor
final class EraseHeldUndrawnTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Erase Held \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private func engine() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        globalThis.__cloudEdits = 0;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          return door.apply(this, arguments);
        })(HealthEngine.screenJson), cloudEdit: (door => function () {
          __cloudEdits += 1;
          return door.apply(this, arguments);
        })(HealthEngine.cloudEdit) });

        """
        return try HealthEngine(source: source, sourceURL: url)
    }

    private struct Erased {
        let store: RecordStore
        let engine: HealthEngine
        let record: String
    }

    private func erasedUndrawn(before: (RecordStore, HealthEngine) async throws -> Void = { _, _ in }) async throws -> Erased {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 3, height: 165)))
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        await XCTAssertSaved(await store.apply(.add(metric: "ldl", value: 2.9, day: "2026-09-10")))
        try await before(store, engine)
        let (filled, deviceId) = (store.recordJSON, store.deviceId)
        let erased = try await engine.eraseOnPhone(recordJSON: filled, historyJSON: nil, now: .now, deviceId: deviceId).record
        XCTAssertNotEqual(erased, filled)
        _ = try engine.blocking { try $0.evaluate("__screenFails = true") }
        let erasures = store.erasures
        XCTAssertNotEqual(store.hold, .heldUndrawn, "a drawn record is not held (S67)")
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e1", session: 1, order: 1)).value
        _ = try engine.blocking { try $0.evaluate("__screenFails = false") }
        XCTAssertEqual(store.erasures, erasures + 1, "the store took the erase in")
        XCTAssertEqual(store.hold, .heldUndrawn, "the erase is held with no drawing (S67)")
        return Erased(store: store, engine: engine, record: erased)
    }

    func testTheChatContextIsTheErasedRecords_US25_AC16f() async throws {
        let now = try Date("2026-11-13T08:00:00.000Z", strategy: .iso8601)
        let erased = try await erasedUndrawn()
        let store = erased.store
        let context = try await erased.engine.chatContext(recordJSON: store.recordJSON, now: now, deviceId: store.deviceId)
        let expected = try await erased.engine.chatContext(recordJSON: erased.record, now: now, deviceId: store.deviceId)
        XCTAssertEqual(context, expected, "the chat is told only the erased record")
    }

    func testTheExportIsTheErasedRecord_US25_AC16f() async throws {
        let erased = try await erasedUndrawn()
        XCTAssertEqual(RecordExport(json: erased.store.recordJSON).json, erased.record)
    }

    func testAppleHealthIsWrittenNothingFromBeforeTheErase_US25_AC16f() async throws {
        let erased = try await erasedUndrawn()
        let suite = "EraseHeldUndrawnTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let health = FakeHealthStore()
        let sync = AppleHealthSync(store: erased.store, engine: erased.engine, client: health, memory: HealthSyncMemory(defaults: defaults))
        await sync.connect()
        await sync.refresh()
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
        XCTAssertTrue(health.saved.isEmpty, "no value from the record the erase replaced")
    }

    func testRemindersComeFromTheErasedRecord_US25_AC16f() async throws {
        var scheduler: ReminderScheduler?
        let erased = try await erasedUndrawn { store, engine in
            let made = ReminderScheduler(center: FakeNotificationCenter(), folder: self.folder, erasures: { store.erasures }) { firstSeen in
                try await engine.reminders(recordJSON: store.recordJSON, now: .now, deviceId: store.deviceId, firstSeen: firstSeen)
            }
            await made.refresh()
            XCTAssertTrue(made.reminders?.upcoming.contains { $0.category == "blood_test_lipids" } == true, "the LDL's reminder before the erase")
            scheduler = made
        }
        let reminders = try XCTUnwrap(scheduler)
        await reminders.refresh()
        let categories = try XCTUnwrap(reminders.reminders?.upcoming.map(\.category))
        XCTAssertFalse(categories.contains("blood_test_lipids"), "no reminder from the record the erase replaced")
        let expected = try await erased.engine.reminders(recordJSON: erased.record, now: .now, deviceId: erased.store.deviceId)
        XCTAssertEqual(categories, expected.upcoming.map(\.category))
    }

    func testANewerRecordThatFailedToDrawNeverMakesTheEraseStale_US25_AC16f() async throws {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        let (filled, deviceId) = (store.recordJSON, store.deviceId)
        let erased = try await engine.eraseOnPhone(recordJSON: filled, historyJSON: nil, now: .now, deviceId: deviceId).record
        _ = try engine.blocking { try $0.evaluate("__screenFails = true") }
        await store.showCloud(HealthEngine.CloudView(record: filled, erase: "e0", session: 1, order: 2)).value
        _ = try engine.blocking { try $0.evaluate("__screenFails = false") }
        XCTAssertEqual(store.recordJSON, filled, "not drawn: nothing moved")
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e1", session: 1, order: 1)).value
        XCTAssertEqual(store.recordJSON, erased, "the erase is held, not dropped as stale")
        XCTAssertNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
        XCTAssertEqual(store.screenErasures, store.erasures)
    }

    /// The Apple Health gate reads the drawing and cannot see an undrawn erase.
    /// No edit may reach the session until the erased record is drawn.
    func testAnEraseHeldUndrawnTakesNoEdit_US25_AC16f() async throws {
        let erased = try await erasedUndrawn()
        let store = erased.store
        let before = try erased.engine.blocking { try $0.evaluate("__cloudEdits").toInt32() }
        let sample = HealthSample(id: UUID(), metric: "weight", value: 70, at: .now, timeZone: .gmt)
        guard case .refused = await store.applyNow(.appleHealth([sample])) else { return XCTFail("an import landed in the held erase") }
        guard case .refused = await store.applyNow(.add(metric: "weight", value: 70, day: "2026-11-13")) else { return XCTFail("an edit landed") }
        XCTAssertEqual(try erased.engine.blocking { try $0.evaluate("__cloudEdits").toInt32() }, before, "nothing reached the session")
        XCTAssertEqual(store.recordJSON, erased.record)
    }

    func testMyDataDrawsNoRowFromBeforeTheErase_US25_AC16f() async throws {
        let erased = try await erasedUndrawn()
        let store = erased.store
        XCTAssertNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest, "no weight row from the record the erase replaced")
        XCTAssertNil(store.myData, "the erased record could not be drawn: My data says it did not load")
        XCTAssertNil(store.plan)
        XCTAssertEqual(store.screenErasures, store.erasures, "the screen no longer shows a record from before the erase")
    }

    func testAnEraseFromASessionNoLongerShownIsCountedAndReplacesNothing_US25_AC16g() async throws {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        let (filled, deviceId) = (store.recordJSON, store.deviceId)
        let erased = try await engine.eraseOnPhone(recordJSON: filled, historyJSON: nil, now: .now, deviceId: deviceId).record
        await store.showCloud(HealthEngine.CloudView(record: filled, erase: "e2", session: 2, order: 1)).value
        let erasures = store.erasures
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e1", session: 1, order: 2), stillShown: { false }).value
        XCTAssertEqual(store.erasures, erasures + 1, "the erase is counted")
        XCTAssertEqual(store.recordJSON, filled, "session 2's record stays")
        XCTAssertEqual(store.cloudErase, "e2")
        XCTAssertTrue(store.predatesErase, "not proven read after the erase: nothing is charted from it")
    }

    /// The same session still held by the store takes the erase even after CloudSync moves on.
    func testAnEraseOfTheSessionTheStoreStillHoldsIsHeld_US25_AC16g() async throws {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        let (filled, deviceId) = (store.recordJSON, store.deviceId)
        let erased = try await engine.eraseOnPhone(recordJSON: filled, historyJSON: nil, now: .now, deviceId: deviceId).record
        await store.showCloud(HealthEngine.CloudView(record: filled, erase: "e0", session: 1, order: 1)).value
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e1", session: 1, order: 2), stillShown: { false }).value
        XCTAssertEqual(store.recordJSON, erased)
        XCTAssertNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
    }

    /// An erase with no record still counts. Never chart from the record that predates it.
    func testAnEraseWithNoRecordIsCountedAndMarksTheRecordHeld_US25_AC16g() async throws {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        let (filled, erasures) = (store.recordJSON, store.erasures)
        await store.showErased(nil).value
        XCTAssertEqual(store.erasures, erasures + 1)
        XCTAssertEqual(store.recordJSON, filled, "no record to put in its place")
        XCTAssertTrue(store.predatesErase)
    }
}
