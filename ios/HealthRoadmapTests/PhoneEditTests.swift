import XCTest
@testable import HealthRoadmap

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

    func testEachEditOutcomeThroughThePhoneEditDoor() async throws {
        let engine = try engine(without: nil)
        let store = try makeStore(engine)
        let weight = RecordEdit.add(metric: "weight", value: 80, day: "2026-10-01")

        await XCTAssertSaved(await store.apply(weight))
        let row = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
        let seen = store.screen
        let before = try bytes(store)

        let empty = await store.applyNow(.healthRecords([]))
        guard case .saved(let counts?) = empty else { return XCTFail("\(empty)") }
        XCTAssertEqual(counts.added, 0)
        XCTAssertEqual(try bytes(store), before)

        let occupied = await store.apply(.add(metric: "weight", value: 82, day: "2026-10-01"))
        guard case .refused(let words, let id?) = occupied else { return XCTFail("\(occupied)") }
        XCTAssertEqual(id, row.id)
        XCTAssertFalse(words.isEmpty)

        let stale = RecordStore.Screen(erase: nil, epoch: (seen.epoch ?? 0) + 1, erasures: seen.erasures, units: seen.units, choices: seen.choices, lpaUnit: seen.lpaUnit)
        let staleResult = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02"), as: stale)
        XCTAssertEqual(staleResult, .refused(message: changed, existingId: nil))

        let otherUnits = RecordStore.Screen(erase: nil, epoch: seen.epoch, erasures: seen.erasures, units: seen.units == "si" ? "conventional" : "si", choices: seen.choices, lpaUnit: seen.lpaUnit)
        let unitsResult = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02"), as: otherUnits)
        XCTAssertEqual(unitsResult, .refused(message: unitsChanged, existingId: nil))

        let otherLpa = seen.showing(lpaUnit: seen.lpaUnit == "nmol/L" ? "mg/dL" : "nmol/L")
        let lpaResult = await store.apply(.add(metric: "lpa", value: 50, day: "2026-10-01"), as: otherLpa)
        XCTAssertEqual(lpaResult, .refused(message: lpaChanged, existingId: nil))
        XCTAssertEqual(try bytes(store), before, "no refusal wrote")

        let erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true })
        guard case .erased = erased else { return XCTFail("\(erased)") }
        let eraseResult = await store.apply(weight, as: seen)
        XCTAssertEqual(eraseResult, .refused(message: changed, existingId: nil))
        let bothResult = await store.apply(weight, as: otherUnits)
        XCTAssertEqual(bothResult, .refused(message: changed, existingId: nil))

        await store.showErased(nil).value
        XCTAssertEqual(store.hold, .predatesErase)
        let predates = await store.apply(weight)
        XCTAssertEqual(predates, .refused(message: changed, existingId: nil))

        let held = try makeStore(engine)
        await XCTAssertSaved(await held.apply(weight))
        let record = held.recordJSON
        _ = try engine.blocking { try $0.evaluate("__screenFails = true") }
        let drawn = await held.draw(record, order: nil, as: .cloudShown(erase: "e1", session: 1), holdUndrawn: true)
        XCTAssertEqual(drawn, .held)
        XCTAssertEqual(held.hold, .heldUndrawn)
        let heldResult = await held.apply(.add(metric: "weight", value: 81, day: "2026-10-02"))
        XCTAssertEqual(heldResult, .refused(message: changed, existingId: nil))
    }

    func testAnEngineWithoutThePhoneEditDoorSavesNothing() async throws {
        let store = try makeStore(try engine(without: "phoneEdit"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: RecordStore.file(in: folders.last!).path(percentEncoded: false)), "the record is on the phone before the edit")
        let before = try bytes(store)
        let result = await store.apply(.add(metric: "weight", value: 80, day: "2026-10-01"))
        XCTAssertEqual(result, .refused(message: "Something went wrong inside the app.", existingId: nil))
        XCTAssertEqual(try bytes(store), before)
        XCTAssertNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
    }
}
