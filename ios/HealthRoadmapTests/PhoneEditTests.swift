import XCTest
@testable import HealthRoadmap

/// US-25 AC11g, AC16f, AC17e, AC49 and US-05 AC2: every outcome of an edit to the phone's file, the
/// same result and the same words through the engine's phoneEdit door and through an engine without
/// it (an over-the-air engine can be older than the app), where the app makes the units checks itself.
@MainActor
final class PhoneEditTests: XCTestCase {
    private let changed = "Your record changed while this was open, so this was not saved. Close this and enter the value again."
    private let unitsChanged = "Your units changed while this was open, so this was not saved. Close this and enter the value again."
    private let lpaChanged = "Your Lp(a) unit changed while this was open, so this was not saved. Close this and enter the value again."
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders { try? FileManager.default.removeItem(at: folder) }
        UnitChoices().save()
    }

    /// The bundled engine, its screen draw failing while `__screenFails` is set; `absent` deleted.
    private func engine(without absent: String?) throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        var source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          return door.apply(this, arguments);
        })(HealthEngine.screenJson) });
        """
        if let absent { source += "\ndelete HealthEngine.\(absent);" }
        return try HealthEngine(source: source, sourceURL: url)
    }

    private func makeStore(_ engine: HealthEngine) throws -> RecordStore {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Phone Edit \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        folders.append(folder)
        return try RecordStore(folder: folder, engine: engine, deviceId: "test")
    }

    private func bytes(_ store: RecordStore) throws -> Data { try Data(contentsOf: RecordStore.file(in: folders.last!)) }

    func testEachEditOutcomeIsTheSameWithAndWithoutThePhoneEditDoor() async throws {
        var seenWords: [String] = []
        for absent in [nil, "phoneEdit"] {
            let name = absent.map { "without \($0)" } ?? "with phoneEdit"
            let engine = try engine(without: absent)
            let store = try makeStore(engine)
            let weight = RecordEdit.add(metric: "weight", value: 80, day: "2026-10-01")

            // Applied.
            await XCTAssertSaved(await store.apply(weight), name)
            let row = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.latest, name)
            let seen = store.screen
            let before = try bytes(store)

            // Unchanged: nothing new is written.
            let empty = await store.applyNow(.healthRecords([]))
            guard case .saved(let counts?) = empty else { return XCTFail("\(name): \(empty)") }
            XCTAssertEqual(counts.added, 0, name)
            XCTAssertEqual(try bytes(store), before, name)

            // Occupied slot: the engine's words and the row that holds the day (AC49).
            let occupied = await store.apply(.add(metric: "weight", value: 82, day: "2026-10-01"))
            guard case .refused(let words, let id?) = occupied else { return XCTFail("\(name): \(occupied)") }
            XCTAssertEqual(id, row.id, name)
            seenWords.append(words)

            // Stale record: a sheet opened on another erase epoch.
            let stale = RecordStore.Screen(erase: nil, epoch: (seen.epoch ?? 0) + 1, erasures: seen.erasures, units: seen.units, choices: seen.choices, lpaUnit: seen.lpaUnit)
            let staleResult = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02"), as: stale)
            XCTAssertEqual(staleResult, .refused(message: changed, existingId: nil), name)

            // Units changed while the sheet was open.
            let otherUnits = RecordStore.Screen(erase: nil, epoch: seen.epoch, erasures: seen.erasures, units: seen.units == "si" ? "conventional" : "si", choices: seen.choices, lpaUnit: seen.lpaUnit)
            let unitsResult = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02"), as: otherUnits)
            XCTAssertEqual(unitsResult, .refused(message: unitsChanged, existingId: nil), name)

            // Lp(a)'s unit changed while the sheet was open.
            let otherLpa = seen.showing(lpaUnit: seen.lpaUnit == "nmol/L" ? "mg/dL" : "nmol/L")
            let lpaResult = await store.apply(.add(metric: "lpa", value: 50, day: "2026-10-01"), as: otherLpa)
            XCTAssertEqual(lpaResult, .refused(message: lpaChanged, existingId: nil), name)
            XCTAssertEqual(try bytes(store), before, "\(name): no refusal wrote")

            // Erase since: a local erase refuses the old sheet, and an erase and a unit change both
            // since the sheet opened give the erase's words, not the units' (the pin is checked first).
            let erased = await store.erasePhone(historyJSON: nil, keepChat: { _, _ in true })
            guard case .erased = erased else { return XCTFail("\(name): \(erased)") }
            let eraseResult = await store.apply(weight, as: seen)
            XCTAssertEqual(eraseResult, .refused(message: changed, existingId: nil), name)
            let bothResult = await store.apply(weight, as: otherUnits)
            XCTAssertEqual(bothResult, .refused(message: changed, existingId: nil), name)

            // Predates erase: an erase that came back with no record holds the record that predates it.
            await store.showErased(nil).value
            XCTAssertEqual(store.hold, .predatesErase, name)
            let predates = await store.apply(weight)
            XCTAssertEqual(predates, .refused(message: changed, existingId: nil), name)

            // Held undrawn: a record held with no drawing takes no edit until it is drawn (AC16f).
            let held = try makeStore(engine)
            await XCTAssertSaved(await held.apply(weight), name)
            let record = held.recordJSON
            _ = try engine.blocking { try $0.evaluate("__screenFails = true") }
            let drawn = await held.draw(record, order: nil, as: .cloudShown(erase: "e1", session: 1), holdUndrawn: true)
            XCTAssertEqual(drawn, .held, name)
            XCTAssertEqual(held.hold, .heldUndrawn, name)
            let heldResult = await held.apply(.add(metric: "weight", value: 81, day: "2026-10-02"))
            XCTAssertEqual(heldResult, .refused(message: changed, existingId: nil), name)
        }
        XCTAssertEqual(seenWords.count, 2)
        XCTAssertEqual(Set(seenWords).count, 1, "the occupied day's words: \(seenWords)")
        XCTAssertFalse(seenWords[0].isEmpty)
    }
}
