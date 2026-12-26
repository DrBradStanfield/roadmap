import XCTest
@testable import HealthRoadmap

@MainActor
final class RemoveValueTests: XCTestCase {
    private var folder: URL!
    private let day = "2024-03-12", earlier = "2024-02-21"
    private let changed = "Not saved: your record changed since you asked."

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Remove Value \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private func engine(adding script: String = "") throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        return try HealthEngine(source: String(contentsOf: url, encoding: .utf8) + "\n" + script, sourceURL: url)
    }

    private static let withoutTheDoors = "HealthEngine = Object.assign({}, HealthEngine, { removeValueJson: undefined, otherUnitJson: undefined });"

    private func store(_ engine: HealthEngine? = nil) async throws -> RecordStore {
        let store = try RecordStore(folder: folder, engine: engine ?? self.engine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.units("si")))
        for (metric, value, day) in [("weight", 80.0, day), ("ldl", 3.2, day), ("ldl", 2.9, earlier)] {
            await XCTAssertSaved(await store.apply(.add(metric: metric, value: value, day: day)))
        }
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 128, diastolic: 82, day: day, replace: false, seenIds: [])))
        return store
    }

    private func row(_ metric: String, in store: RecordStore) throws -> MyData.Row {
        let data = try XCTUnwrap(store.myData)
        return try XCTUnwrap((data.vitals + data.bloodTests).first { $0.metric == metric }, metric)
    }

    private func history(_ metric: String, in store: RecordStore) async throws -> MetricHistory {
        let read = await store.chart(for: metric)?.history
        return try XCTUnwrap(read, metric)
    }

    private func removal(_ metric: String, on day: String, in store: RecordStore) async throws -> RecordStore.Removal {
        let history = try await history(metric, in: store)
        let removable = await store.removable(try row(metric, in: store), in: history)
        let value = try XCTUnwrap(history.rows.first { $0.isActive && $0.day == day })
        return try XCTUnwrap(AllDataView.removal(value, in: removable, revision: store.revision))
    }

    private func rows(_ store: RecordStore) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any])
        return ["measurements", "labValues"].flatMap { record[$0] as? [[String: Any]] ?? [] }
    }

    func testTheQuestionNamesTheTestTheValueAndTheDayItsRowShows_US04_AC12() async throws {
        let store = try await store()
        let ldl = try await removal("ldl", on: day, in: store)
        XCTAssertEqual(ldl.body, "LDL cholesterol 3.2 mmol/L, \(DayText.short(day)). It will stop counting towards your plan. Your record keeps it, marked as an error.")
        XCTAssertEqual(ldl.words, .init(action: "Remove", title: "Remove this value?", remove: "Remove this value", keep: "Keep it", changed: changed))
        let pressure = try await removal(MyData.bloodPressure, on: day, in: store)
        XCTAssertTrue(pressure.body.hasPrefix("Blood pressure 128/82 mmHg, "), pressure.body)
        XCTAssertEqual(pressure.ids.count, 2, "both halves are one reading")
    }

    func testARemovedValueStaysAsAnErrorAndTheEarlierOneCounts_US04_AC12() async throws {
        let store = try await store()
        let ldl = try await removal("ldl", on: day, in: store)
        let (count, saves) = (try rows(store).count, store.ownSaves)
        await XCTAssertSaved(await store.remove(ldl))
        XCTAssertEqual(store.ownSaves, saves + 1)
        XCTAssertEqual(try rows(store).count, count, "no row is deleted")
        XCTAssertEqual(try rows(store).first { $0["id"] as? String == ldl.rowId }?["status"] as? String, "entered-in-error")
        XCTAssertEqual(try row("ldl", in: store).latest?.day, earlier, "My health shows the value before it")
        let history = try await history("ldl", in: store)
        let struck = try XCTUnwrap(history.rows.first { $0.id == ldl.rowId })
        XCTAssertFalse(struck.isActive)
        let again = await store.removable(try row("ldl", in: store), in: history)
        XCTAssertNil(AllDataView.removal(struck, in: again, revision: store.revision), "a struck row offers no Remove")
        let reopened = try RecordStore(folder: folder, engine: engine(), deviceId: "test")
        XCTAssertEqual(reopened.recordJSON, store.recordJSON, "saved to the phone's file")
    }

    func testAPressureIsRemovedWhole_US04_AC12() async throws {
        let store = try await store()
        let pressure = try await removal(MyData.bloodPressure, on: day, in: store)
        await XCTAssertSaved(await store.remove(pressure))
        let halves = try rows(store).filter { ["systolic_bp", "diastolic_bp"].contains($0["metricType"] as? String) }
        XCTAssertEqual(halves.map { $0["status"] as? String }, ["entered-in-error", "entered-in-error"])
        XCTAssertNil(try row(MyData.bloodPressure, in: store).latest)
    }

    func testAChangeOrAnEraseSinceTheQuestionRemovesNothing_US04_AC12() async throws {
        let store = try await store()
        let ldl = try await removal("ldl", on: day, in: store)
        await XCTAssertSaved(await store.apply(.correct(id: ldl.rowId, value: 3.4)))
        let corrected = store.recordJSON
        let refused = await store.remove(ldl)
        XCTAssertEqual(refused, .refused(message: changed, existingId: nil))
        XCTAssertEqual(store.recordJSON, corrected)

        let weight = try await removal("weight", on: day, in: store)
        let erased = await store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(erased, .erased(chatErased: true))
        let after = store.recordJSON
        let late = await store.remove(weight)
        XCTAssertEqual(late, .refused(message: changed, existingId: nil))
        XCTAssertEqual(store.recordJSON, after)
    }

    func testAFailedSaveSaysACorrectionsWordsAndCanBeRetried_US04_AC12() async throws {
        let store = try await store()
        let ldl = try await removal("ldl", on: day, in: store)
        let (before, moved) = (store.recordJSON, folder.appendingPathExtension("away"))
        try FileManager.default.moveItem(at: folder, to: moved)
        let correction = await store.apply(.correct(id: ldl.rowId, value: 3.4))
        let removed = await store.remove(ldl)
        guard case .refused(let words, _) = removed else { return XCTFail("the save failed") }
        XCTAssertFalse(words.isEmpty)
        guard case .refused = correction else { return XCTFail("a correction fails too") }
        XCTAssertEqual(store.recordJSON, before)
        try FileManager.default.moveItem(at: moved, to: folder)
        await XCTAssertSaved(await store.remove(ldl))
    }

    func testAnEngineWithoutTheDoorsOffersNeither_US04_AC12_US03_AC8() async throws {
        let store = try await store(engine(adding: Self.withoutTheDoors))
        let history = try await history("ldl", in: store)
        let removable = await store.removable(try row("ldl", in: store), in: history)
        XCTAssertNil(removable)
        XCTAssertFalse(AllDataView.footer(history.rows, movable: nil, removable: removable, revision: store.revision).contains("remove"))
        let offer = await store.otherUnit(for: try row("ldl", in: store), typed: "130")
        XCTAssertNil(offer)
    }

    func testTheFooterSaysHowToRemoveOnlyWhenARowCanBe_US04_AC12() async throws {
        let store = try await store()
        let history = try await history("ldl", in: store)
        let removable = await store.removable(try row("ldl", in: store), in: history)
        let footer = { (revision: Int) in AllDataView.footer(history.rows, movable: nil, removable: removable, revision: revision) }
        XCTAssertTrue(footer(store.revision).hasSuffix(" Swipe left on a value to remove it."))
        XCTAssertFalse(footer(store.revision + 1).contains("remove"), "an older read offers nothing")
    }

    func testTheWrongUnitQuestionChangesTheUnitAndSavesNothing_US03_AC8() async throws {
        let store = try await store()
        let (ldl, before, seen) = (try row("ldl", in: store), store.recordJSON, store.screen)
        let asked = await store.otherUnit(for: ldl, typed: "130")
        let offer = try XCTUnwrap(asked)
        XCTAssertEqual(offer, OtherUnitOffer(unit: "conventional", question: "Is this in mg/dL?", action: "Change to mg/dL"))
        for typed in ["3.2", "99999"] {
            let none = await store.otherUnit(for: ldl, typed: typed)
            XCTAssertNil(none, typed)
        }
        let change = await store.changeUnit(of: ldl, to: offer.unit, on: seen)
        let shown = try XCTUnwrap(change)
        XCTAssertEqual(store.recordJSON, before, "only the unit shown changed")
        XCTAssertEqual(shown.row.unit, "mg/dL")
        await XCTAssertSaved(await store.apply(.add(metric: "ldl", value: 130, day: "2024-04-02"), as: shown.seen))
        XCTAssertEqual(try row("ldl", in: store).latest?.value, "130", "the digits are read in the unit chosen")
    }

    func testTheUnitChangeKeepsTheSheetsOwnGuard_US03_AC8() async throws {
        let store = try await store()
        let (ldl, seen) = (try row("ldl", in: store), store.screen)
        let erased = await store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(erased, .erased(chatErased: true))
        await XCTAssertSaved(await store.apply(.units("si")))
        let change = await store.changeUnit(of: ldl, to: "conventional", on: seen)
        let shown = try XCTUnwrap(change)
        let late = await store.apply(.add(metric: "ldl", value: 130, day: day), as: shown.seen)
        XCTAssertEqual(late, .refused(message: RecordStore.recordChanged, existingId: nil))
    }

    func testAUnitSwitchedElsewhereAfterTheChangeIsRefused_US03_AC8() async throws {
        let store = try await store()
        let (ldl, seen) = (try row("ldl", in: store), store.screen)
        await XCTAssertSaved(await store.apply(.units("conventional")))
        let change = await store.changeUnit(of: ldl, to: "conventional", on: seen)
        let shown = try XCTUnwrap(change)
        XCTAssertEqual(shown.row.unit, "mg/dL")
        await XCTAssertSaved(await store.apply(.units("si")))
        let before = store.recordJSON
        let late = await store.apply(.add(metric: "ldl", value: 5, day: "2024-04-02"), as: shown.seen)
        if case .saved = late { XCTFail("5 mg/dL was saved as 5 mmol/L") }
        XCTAssertEqual(store.recordJSON, before)
    }
}
