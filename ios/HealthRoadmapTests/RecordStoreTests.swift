import CryptoKit
import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class RecordStoreTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        // A percent-encoded space in Application Support can hide the existing record.
        folder = FileManager.default.temporaryDirectory.appending(path: "Record Store \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // A run killed before its tearDown can leave a per-test unit saved on the simulator.
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private var file: URL { folder.appending(path: "health-roadmap.json") }

    private func store() throws -> RecordStore {
        try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
    }

    func testFirstLaunchWritesAnEmptyRecord() throws {
        let store = try store()
        let onDisk = try String(contentsOf: file, encoding: .utf8)
        XCTAssertEqual(onDisk, store.recordJSON)
        XCTAssertTrue(onDisk.contains("\"measurements\":[]"))
        XCTAssertNotNil(store.myData)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false)), ["health-roadmap.json"])
    }

    func testAnAddedValueIsOnDiskAndSurvivesARelaunch() async throws {
        let first = try store()
        await XCTAssertSaved(await first.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), first.recordJSON)

        let relaunched = try store()
        XCTAssertEqual(relaunched.myData?.vitals.first?.latest?.day, "2026-10-20")
    }

    func testARefusedEditLeavesTheFileUntouched() async throws {
        let store = try store()
        let before = try Data(contentsOf: file)
        guard case .refused(let message, _) = await store.apply(.add(metric: "systolic_bp", value: 400, day: "2026-10-20")) else {
            return XCTFail("a systolic of 400 must be refused")
        }
        XCTAssertFalse(message.isEmpty)
        XCTAssertEqual(try Data(contentsOf: file), before)
    }

    func testAHeldDayNamesItsRowSoTheAppCanAskBeforeCorrecting() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        guard case .refused(_, let existingId?) = await store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")) else {
            return XCTFail("a second weight for the day must name the row that holds it")
        }
        await XCTAssertSaved(await store.apply(.correct(id: existingId, value: 82)))
        XCTAssertEqual(store.myData?.vitals.first?.latest?.value, "82.0")
    }

    func testOnlyThePersonsOwnSavesAreCounted_US57() async throws {
        let store = try store()
        XCTAssertEqual(store.ownSaves, 0)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        XCTAssertEqual(store.ownSaves, 1, "a My data edit counts")
        _ = await store.apply(.add(metric: "systolic_bp", value: 400, day: "2026-10-20"))
        XCTAssertEqual(store.ownSaves, 1, "a refusal does not")
        await XCTAssertSaved(await store.applyNow(.add(metric: "waist", value: 90, day: "2026-10-20")))
        XCTAssertEqual(store.ownSaves, 1, "an edit no sheet opened (Apple Health) does not")
        await XCTAssertSaved(await store.apply(.units("conventional")))
        XCTAssertEqual(store.ownSaves, 1, "a units choice does not")
    }

    func testAnEditThatChangesNothingIsNotCounted_US57() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.profile(sex: "male")))
        XCTAssertEqual(store.ownSaves, 1)
        let before = store.recordJSON
        await XCTAssertSaved(await store.apply(.profile(sex: "male")))
        XCTAssertEqual(store.recordJSON, before, "the engine wrote nothing")
        XCTAssertEqual(store.ownSaves, 1, "so nothing is counted")
    }

    func testTheValueHistoryFollowsACorrection() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let firstHistory = await store.chart(for: "weight")?.history
        let first = try XCTUnwrap(firstHistory)
        XCTAssertEqual(first.rows.map(\.value), ["80.0"])
        XCTAssertEqual(store.shownHistory(for: "weight"), first, "kept for the page to draw")
        let again = await store.chart(for: "weight")?.history
        XCTAssertEqual(again, first, "asked again: the same answer")
        let id = try XCTUnwrap(first.rows.first?.id)
        await XCTAssertSaved(await store.apply(.correct(id: id, value: 82)))
        let afterHistory = await store.chart(for: "weight")?.history
        let after = try XCTUnwrap(afterHistory)
        XCTAssertEqual(after.rows.first { $0.status == "active" }?.value, "82.0", "the correction shows, not the cached history")
        XCTAssertEqual(after.rows.count, 2)
        let waist = await store.chart(for: "waist")?.history
        XCTAssertNotNil(waist, "another metric is asked for afresh")
    }

    func testAnEraseOrAUnitSwitchDropsTheKeptCharts_AC21() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "ldl", value: 2.9, day: "2026-10-20")))
        _ = await store.chart(for: "ldl")
        XCTAssertNotNil(store.shownChart(for: "ldl"), "kept")
        guard case .erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true }) else { return XCTFail("not erased") }
        XCTAssertNil(store.shownChart(for: "ldl"), "nothing from before the erase")

        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        _ = await store.chart(for: "weight")
        XCTAssertNotNil(store.shownChart(for: "weight"))
        let units = store.myData?.unitSystem == "si" ? "conventional" : "si"
        await XCTAssertSaved(await store.apply(.units(units)))
        XCTAssertNil(store.shownChart(for: "weight"), "nothing in the old units")
    }

    func testHistoriesFromOlderRevisionsAreDropped() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        _ = await store.chart(for: "weight")?.history
        XCTAssertNotNil(store.shownChart(for: "weight"))
        await XCTAssertSaved(await store.apply(.add(metric: "waist", value: 90, day: "2026-10-20")))
        XCTAssertNotNil(store.shownChart(for: "weight"), "kept to draw until a newer one lands")
        XCTAssertNil(store.shownHistory(for: "weight"), "but not current")
        async let first = store.chart(for: "waist")
        async let second = store.chart(for: "waist")
        let (a, b) = await (first?.history, second?.history)
        XCTAssertEqual(a, b)
        XCTAssertNil(store.shownChart(for: "weight"), "the older revision's history was dropped")
        XCTAssertEqual(store.shownChart(for: "waist")?.history, a)
    }

    func testAFailedReadIsNotKeptSoAskingAgainReadsAgain_US58() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__historyCalls = 0;
        globalThis.__historyFails = true;
        HealthEngine = Object.assign({}, HealthEngine, { historyJson: (door => function () {
          __historyCalls += 1;
          if (__historyFails) throw new Error('test: the history read fails');
          return door.apply(this, arguments);
        })(HealthEngine.historyJson) });

        """
        let engine = try HealthEngine(source: source, sourceURL: url)
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let calls = { try engine.blocking { try $0.evaluate("__historyCalls").toInt32() } }
        let before = try calls()
        let revision = store.revision

        let failed = await store.chart(for: "weight")
        XCTAssertNil(failed, "the engine threw")
        XCTAssertNil(store.shownChart(for: "weight"), "a failure is not kept")
        XCTAssertEqual(try calls(), before + 1)
        let again = await store.chart(for: "weight")
        XCTAssertNil(again)
        XCTAssertEqual(try calls(), before + 2, "the same revision asked again calls the engine again")

        _ = try engine.blocking { try $0.evaluate("__historyFails = false") }
        let landed = await store.chart(for: "weight")
        XCTAssertEqual(landed?.history.rows.map(\.value), ["80.0"], "Try again lands the values")
        XCTAssertEqual(try calls(), before + 3)
        _ = await store.chart(for: "weight")
        XCTAssertEqual(try calls(), before + 3, "a chart that landed is kept: no fourth call")
        XCTAssertEqual(store.revision, revision, "all at one revision")
    }

    func testAScreenFromBeforeAFailedEraseDrawSaysNothing_US58() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        let waist = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "waist" })
        XCTAssertEqual(MetricDetailView.screenHasReading(weight, in: store), true)
        XCTAssertEqual(MetricDetailView.screenHasReading(waist, in: store), false)
        await store.showErased(HealthEngine.CloudView(record: store.recordJSON, erase: "e1", session: 1, order: 0)).value
        XCTAssertTrue(store.predatesErase)
        XCTAssertNil(store.readable, "nothing from before the erase is readable")
        XCTAssertNil(store.myData, "My data shows its record-did-not-load state")
        XCTAssertNil(store.problem, "the fallback heading, Your record did not load")
        XCTAssertNil(store.plan)
        XCTAssertNil(MetricDetailView.screenHasReading(weight, in: store), "it predates the erase")
        await store.redraw().value
        XCTAssertNil(store.readable, "a redraw of the erased record is still unreadable")
        XCTAssertNil(store.myData)
        XCTAssertNil(MetricDetailView.screenHasReading(weight, in: store), "a redraw of the erased record never catches up")
        XCTAssertNil(MetricDetailView.screenHasReading(waist, in: store))
    }

    // A failed draw advances the cloud stamp only if the store holds the erase.
    func testOnlyAStaleEraseViewUnderANewerDrawnRecordCatchesTheScreenUp_US58() async throws {
        let engine = try HealthEngine()
        let cloud = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web") }

        let stale = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await stale.showCloud(HealthEngine.CloudView(record: cloud, erase: "e2", session: 1, order: 2)).value
        await stale.showErased(HealthEngine.CloudView(record: cloud, erase: "e2", session: 1, order: 1)).value
        XCTAssertFalse(stale.predatesErase, "the record shown was stamped after the erase")

        let threw = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await threw.showErased(HealthEngine.CloudView(record: "not a record", erase: "e2", session: 1, order: 3)).value
        XCTAssertEqual(threw.recordJSON, "not a record", "the erase view is the record held")
        XCTAssertNil(threw.myData)
        XCTAssertFalse(threw.predatesErase, "nothing from before the erase is shown")

        let undrawn = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await undrawn.showCloud(HealthEngine.CloudView(record: cloud, erase: "e1", session: 1, order: 3)).value
        await undrawn.showCloud(HealthEngine.CloudView(record: "not a record", erase: "e1", session: 1, order: 5)).value
        let erased = try engine.blocking { try $0.eraseOnPhone(recordJSON: cloud, historyJSON: nil, now: .now, deviceId: "test") }.record
        await undrawn.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 4)).value
        XCTAssertEqual(undrawn.recordJSON, erased, "the erase landed")
        XCTAssertFalse(undrawn.predatesErase, "a record only handed over never makes an erase stale")

        let heldNewer = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await heldNewer.showCloud(HealthEngine.CloudView(record: cloud, erase: "e1", session: 1, order: 3)).value
        await heldNewer.showCloud(HealthEngine.CloudView(record: "not a record", erase: "e2", session: 1, order: 5)).value
        XCTAssertEqual(heldNewer.hold, .heldUndrawn, "the newer erased record is held")
        await heldNewer.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 4)).value
        XCTAssertEqual(heldNewer.recordJSON, "not a record", "the newer held record stays: it holds the erase")
        XCTAssertFalse(heldNewer.predatesErase, "nothing from before the erase is shown")

        let phone = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await phone.showCloud(HealthEngine.CloudView(record: cloud, erase: "e1", session: 1, order: 7)).value
        await phone.showPhone().value
        await phone.showErased(HealthEngine.CloudView(record: cloud, erase: "e2", session: 1, order: 6)).value
        XCTAssertTrue(phone.predatesErase, "the phone's file drawn since resets the stamp")
    }

    func testAPageOpenedAfterAFailedEraseDrawNeverChartsTheErasedRecord_US25_AC21() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        _ = await store.chart(for: "weight")
        XCTAssertNotNil(store.shownChart(for: "weight"), "kept before the erase")
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }, "the page's row, taken before the erase")
        await store.showErased(HealthEngine.CloudView(record: store.recordJSON, erase: "e1", session: 1, order: 0)).value
        XCTAssertNil(store.readable, "nothing from before the erase is readable")
        XCTAssertNil(store.myData, "My data shows its record-did-not-load state")
        XCTAssertNil(store.problem, "the fallback heading, Your record did not load")
        XCTAssertNil(store.shownChart(for: "weight"), "the erase dropped it")
        await store.redraw().value
        XCTAssertNil(store.readable, "a redraw of the erased record is still unreadable")
        XCTAssertNil(store.myData)
        let read = await store.chart(for: "weight")
        XCTAssertNil(read, "a page opened now reads nothing from the erased record")
        XCTAssertNil(store.shownChart(for: "weight"), "and nothing is kept for the next page")
        let stale = try XCTUnwrap(MetricReadTests.chart(["80.0"]))
        store.histories["weight"] = RecordStore.KeptHistory(stamp: RecordStore.Stamp(revision: store.revision, draws: nil), chart: stale)
        XCTAssertNil(store.shownChart(for: "weight"), "never drawn from the erased record")
        XCTAssertNil(store.shownHistory(for: "weight"), "never opens a correction on it")
        XCTAssertNil(MetricDetailView.screenHasReading(weight, in: store), "no screen to claim from")
        let page = MetricRead.page(MetricRead.transition(.reading(revision: store.revision), .landed(revision: store.revision, read)),
                                   revision: store.revision, problem: store.problem, kept: store.shownChart(for: "weight"),
                                   hasReadings: true, screenHasReading: MetricDetailView.screenHasReading(weight, in: store))
        XCTAssertEqual(MetricReadTests.named(page), "failed: unknown", "no claim either way, and Try again")
        XCTAssertEqual(MetricRead.couldNotRead(weight.label, stillInRecord: false), "Your \(weight.label) values could not be read.")
    }

    func testAStaleHistoryNeverGivesACorrectionItsHint() async throws {
        let store = try store()
        await XCTAssertSaved(await store.setLpaUnit("nmol/L").value)
        await XCTAssertSaved(await store.apply(.add(metric: "lpa", value: 100, day: "2026-10-19"), as: store.screen))
        let read = await store.chart(for: "lpa")?.history
        let value = try XCTUnwrap(read?.rows.first)
        XCTAssertEqual(read?.unit, "nmol/L")
        XCTAssertEqual(store.correctionHint(for: value.id, metric: "lpa", unit: "nmol/L", on: store.screen), value.value)

        await XCTAssertSaved(await store.setLpaUnit("mg/dL").value)
        XCTAssertNil(store.shownHistory(for: "lpa"), "the old unit's history is not current")
        XCTAssertNil(store.shownChart(for: "lpa"), "dropped: a page never draws the old unit (US-25 AC21, adversary R1)")
        let seen = store.screen
        XCTAssertEqual(seen.lpaUnit, "mg/dL")
        XCTAssertNil(store.correctionHint(for: value.id, metric: "lpa", unit: seen.lpaUnit, on: seen), "no hint rather than 100 mg/dL")

        _ = await store.chart(for: "lpa")?.history
        let hint = store.correctionHint(for: value.id, metric: "lpa", unit: seen.lpaUnit, on: seen)
        XCTAssertNotNil(hint, "the fresh history, in mg/dL, gives it")
        XCTAssertNotEqual(hint, value.value)
        XCTAssertNil(store.correctionHint(for: value.id, metric: "lpa", unit: "nmol/L", on: seen.showing(lpaUnit: "nmol/L")))
    }

    func testACorrectionHintIsNeverInAnotherUnit() async throws {
        let store = try store()
        let (_, other) = otherUnits(store)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-19")))
        let first = await store.chart(for: "weight")?.history
        let read = try XCTUnwrap(first)
        let value = try XCTUnwrap(read.rows.first)
        let seen = store.screen
        XCTAssertEqual(store.correctionHint(for: value.id, metric: "weight", unit: read.unit, on: seen), value.value)

        await XCTAssertSaved(await store.apply(.units(other)))
        let again = await store.chart(for: "weight")?.history
        let fresh = try XCTUnwrap(again)
        XCTAssertNotEqual(fresh.unit, read.unit)
        XCTAssertNil(store.correctionHint(for: value.id, metric: "weight", unit: read.unit, on: seen), "no hint in the other unit")
        XCTAssertNotNil(store.correctionHint(for: value.id, metric: "weight", unit: fresh.unit, on: store.screen))
    }

    func testALabCorrectionHintIsInTheRowsOwnUnit_US25_AC25() async throws {
        let engine = try HealthEngine()
        let now = Date()
        let fresh = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(fresh.utf8)) as? [String: Any])
        let lab = { (id: String, value: Double, unit: String, day: String) -> [String: Any] in
            ["id": id, "metricName": "zinc_custom", "value": value, "unit": unit, "referenceLow": NSNull(), "referenceHigh": NSNull(),
             "recordedAt": "\(day)T00:00:00.000Z", "createdAt": "\(day)T09:00:00.000Z", "source": "lab_import", "status": "active", "correctsId": NSNull()]
        }
        record["labValues"] = [lab("z1", 12, "µmol/L", "2026-08-01"), lab("z2", 80, "µg/dL", "2026-09-01")]
        try JSONSerialization.data(withJSONObject: record).write(to: file)
        let store = try store()
        _ = await store.chart(for: "zinc custom", series: "lab")
        XCTAssertEqual(store.correctionHint(for: "z1", metric: "zinc custom", series: "lab", unit: "µmol/L", on: store.screen), "12")
        XCTAssertNil(store.correctionHint(for: "z1", metric: "zinc custom", series: "lab", unit: "µg/dL", on: store.screen), "never in another unit")
        XCTAssertNil(store.correctionHint(for: "z1", metric: "zinc custom", unit: "µmol/L", on: store.screen), "nor from a core history of that name")
    }

    func testTheRevisionMovesOnlyOnAChange() async throws {
        let store = try store()
        let before = store.revision
        await store.showPhone().value
        XCTAssertEqual(store.revision, before, "the same record")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-19")))
        XCTAssertGreaterThan(store.revision, before)
    }

    func testThePlanFollowsTheStoredRecord() async throws {
        let store = try store()
        let engine = try HealthEngine()
        let shown = store.recordJSON
        XCTAssertThrowsError(try engine.blocking { try $0.plan(recordJSON: shown, now: .now, deviceId: "test") }, "an empty record has no height or sex")

        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1975, birthMonth: 6, height: 178)))
        XCTAssertTrue(suggestionIds(store.plan).contains("measure-bp"), "no reading yet: the blood pressure prompt (US-77 AC8)")
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 150, diastolic: 95, day: "2026-10-20", replace: false)))
        XCTAssertFalse(suggestionIds(store.plan).contains { $0 == "measure-bp" || $0.hasPrefix("bp-") }, "\(suggestionIds(store.plan))")
        let before = suggestionIds(store.plan)
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 182, diastolic: 95, day: "2026-10-21", replace: false)))
        XCTAssertEqual(store.myData?.vitals.first { $0.metric == MyData.bloodPressure }?.latest?.value, "182/95", "the reading reaches the record")
        XCTAssertEqual(suggestionIds(store.plan), before, "no card for a 182/95 reading: \(suggestionIds(store.plan))")
        XCTAssertFalse(suggestionIds(store.plan).contains("bp-crisis"))
    }

    func testOneEditDrawsMyDataAndThePlanInOneEngineCall() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__doors = [];
        HealthEngine = Object.fromEntries(Object.entries(HealthEngine).map(([name, door]) => [name,
          typeof door === 'function' ? function () { __doors.push(name); return door.apply(this, arguments); } : door]));

        """
        let engine = try HealthEngine(source: source, sourceURL: url)
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let doors = { try engine.blocking { try $0.evaluate("__doors.splice(0).join(' ')").toString() ?? "" } }
        XCTAssertEqual(try doors(), "newRecordJson screenJson", "the launch draws both screens at once")
        guard case .needsDetails = store.plan else { return XCTFail("an empty record: health-core's PlanError") }

        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1975, birthMonth: 6, height: 178)))
        XCTAssertEqual(try doors(), "phoneEdit screenJson")
        guard case .planned = store.plan else { return XCTFail("the edit's one call planned the new record") }

        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: MyHealthHost.view(store: store, engine: engine))
        window.makeKeyAndVisible()
        try await Task.sleep(for: .milliseconds(300))
        window.isHidden = true
        XCTAssertEqual(try doors().split(separator: " ").filter { $0 != "historyJson" }, [], "My health draws the stored plan and plans nothing itself")
    }

    func testAReturnRedrawsThePlanOfAnUnchangedRecord() async throws {
        let store = try store()
        let year = Calendar.current.component(.year, from: .now)
        // The record plan starts colorectal screening at 45.
        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: year - 44, birthMonth: 1, height: 178)))
        XCTAssertFalse(suggestionIds(store.plan).contains("screening-colorectal"))
        let record = store.recordJSON
        await store.redraw(now: .now.addingTimeInterval(366 * 86_400)).value
        XCTAssertEqual(store.recordJSON, record, "only the time moved")
        XCTAssertTrue(suggestionIds(store.plan).contains("screening-colorectal"), "a birthday crossed the age gate: \(suggestionIds(store.plan))")
    }

    // The engine judges age at UTC-12, so the birth month starts at noon UTC.
    func testAReturnWithinOneLocalDayCrossesTheMiddayUTCSwitchToAdult() async throws {
        let store = try store()
        let year = Calendar.current.component(.year, from: .now) + 1
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let before = try XCTUnwrap(utc.date(from: DateComponents(year: year, month: 1, day: 1, hour: 11, minute: 30)))
        let after = before.addingTimeInterval(3_600)
        XCTAssertTrue(Calendar.current.isDate(before, inSameDayAs: after), "the two returns fall on one local day")
        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: year - 18, birthMonth: 1, height: 178)))

        await store.redraw(now: before).value
        XCTAssertEqual(suggestionIds(store.plan), ["adults-only"], "17 until midday UTC")
        await store.redraw(now: after).value
        XCTAssertFalse(suggestionIds(store.plan).contains("adults-only"), "18 after it: \(suggestionIds(store.plan))")
    }

    private func suggestionIds(_ plan: PlanState?) -> [String] {
        guard case .planned(_, let sections) = plan else { return [] }
        return sections.flatMap(\.cards).flatMap(\.suggestions).map(\.id)
    }

    func testTheRecordIsKeptOutOfBackups() throws {
        // Exclude the folder, not the file, because atomic saves replace the file.
        let store = try RecordStore(folder: RecordStore.appFolder(in: folder), engine: HealthEngine(), deviceId: "test")
        var holder = store.file.deletingLastPathComponent()
        holder.removeAllCachedResourceValues()
        XCTAssertEqual(try holder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func testTheDeviceIdIsKeptOutOfBackupsWithTheRecord() throws {
        // A restored phone needs a new id or both phones sync as the same device.
        let marked = try RecordStore.appFolder(in: folder)
        let id = try RecordStore.deviceId(in: marked)
        XCTAssertTrue(id.hasPrefix("ios-"))
        XCTAssertEqual(try RecordStore.deviceId(in: marked), id, "the same install keeps its id")

        let restored = try RecordStore.appFolder(in: folder.appending(path: "Restored phone"))
        XCTAssertNotEqual(try RecordStore.deviceId(in: restored), id, "a folder without the id is a new device")
    }

    func testJSONThatIsNotARecordIsNeverOverwritten() async throws {
        try Data("null".utf8).write(to: file)
        let store = try store()
        XCTAssertNotNil(store.problem)
        if case .saved = await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")) {
            XCTFail("an edit must not write over a file that is not a record")
        }
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "null")
    }

    func testAnUnreadableRecordIsNeverOverwritten() async throws {
        try Data("not a record".utf8).write(to: file)
        let store = try store()
        XCTAssertNil(store.myData)
        XCTAssertNotNil(store.problem)
        if case .saved = await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")) {
            XCTFail("an edit must not write over a record the app cannot read")
        }
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "not a record")
    }

    func testAnUnreadableRecordIsExplainedWithoutTheEnginesExceptionText_US25_AC6b() throws {
        try Data("{\"schemaVersion\": 1, \"measurements\": [".utf8).write(to: file)
        let problem = try XCTUnwrap(try store().problem?.words)
        for developerText in ["SyntaxError", "TypeError", "JSON Parse", "engine failed", "EOF"] {
            XCTAssertFalse(problem.contains(developerText), problem)
        }
        XCTAssertTrue(problem.contains("nothing will be saved over it"), problem)
    }

    func testTheEnginesWordsForThePersonStayVisible_US25_AC6b() throws {
        try Data("[]".utf8).write(to: file)
        let notRecord = try XCTUnwrap(try store().problem?.words)
        XCTAssertTrue(notRecord.hasSuffix("nothing will be saved over it. This file is not a health record."), notRecord)
        try Data("{\"schemaVersion\": 999, \"measurements\": []}".utf8).write(to: file)
        let tooNew = try XCTUnwrap(try store().problem?.words)
        XCTAssertTrue(tooNew.hasSuffix("A newer version of this app wrote this record. Update the app to open it."), tooNew)
        let engine = try HealthEngine()
        XCTAssertThrowsError(try engine.blocking { try $0.eraseOnPhone(recordJSON: "[]", historyJSON: nil, now: .now, deviceId: "test") }) {
            XCTAssertEqual($0.localizedDescription, "This file is not a health record.")
        }
        XCTAssertThrowsError(try engine.blocking { try $0.eraseOnPhone(recordJSON: "{\"hello\": 1}", historyJSON: nil, now: .now, deviceId: "test") }) {
            XCTAssertEqual($0.localizedDescription, "Something went wrong inside the app.")
        }
    }

    func testOnlyARefusedRecordSaysItCouldNotBeOpened_US65_AC7() throws {
        let refusals: [Data] = [Data("not a record".utf8), Data("[]".utf8), Data("{\"schemaVersion\": 999, \"measurements\": []}".utf8), Data([0xFF, 0xFE, 0x00, 0xD8])]
        for bytes in refusals {
            try bytes.write(to: file)
            let problem = try XCTUnwrap(try store().problem)
            XCTAssertEqual(problem.heading, "Your record could not be opened", problem.words)
            XCTAssertTrue(problem.words.hasPrefix("Your saved record could not be opened, so nothing will be saved over it."), problem.words)
            XCTAssertFalse(problem.words.contains("open it again"), problem.words)
        }

        try Data("{}".utf8).write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file.path(percentEncoded: false))
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path(percentEncoded: false)) }
        let unread = try XCTUnwrap(try store().problem)
        XCTAssertEqual(unread.heading, "Your record did not load", unread.words)
        XCTAssertTrue(unread.words.hasPrefix("Your saved record did not load, so nothing will be saved over it."), unread.words)
        XCTAssertTrue(unread.words.hasSuffix("Close the app and open it again to try again."), unread.words)

        let fault = RecordProblem(HealthEngine.EngineError.callFailed("TypeError: undefined is not an object"))
        XCTAssertFalse(fault.refused)
        XCTAssertEqual(fault.heading, "Your record did not load")
        XCTAssertTrue(fault.words.hasSuffix("Close the app and open it again; if this keeps happening, contact us."), fault.words)
        // Judge refusal by the failure reason, never the exception text.
        XCTAssertTrue(RecordProblem.refuses(HealthEngine.EngineError.callFailed("RecordShapeError: Not a health-roadmap.json", reason: .invalidRecord)))
        XCTAssertFalse(RecordProblem.refuses(HealthEngine.EngineError.callFailed("SyntaxError: JSON Parse error")))
    }

    func testARefusedProfileValueSaysItInPlainWords_US54_AC5c() async throws {
        let store = try store()
        let before = store.recordJSON
        // Use a later month in UTC+14 within the local year to avoid the schema’s year cap.
        var furthestAhead = Calendar(identifier: .gregorian)
        furthestAhead.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 14 * 3600))
        let (year, month) = (furthestAhead.component(.year, from: .now), furthestAhead.component(.month, from: .now))
        if month < 12, year == Calendar(identifier: .gregorian).component(.year, from: .now) {
            guard case .refused(let future, _) = await store.apply(.profile(birthYear: year, birthMonth: month + 1)) else {
                return XCTFail("a birth month in the future must be refused")
            }
            XCTAssertEqual(future, "Your birth month cannot be in the future.")
        }
        guard case .refused(let short, _) = await store.apply(.profile(height: 30)) else { return XCTFail("30 cm must be refused") }
        XCTAssertEqual(short, "Height must be at least 50 cm.")
        XCTAssertEqual(store.recordJSON, before)
    }

    private func otherUnits(_ store: RecordStore) -> (record: String, other: String) {
        let record = store.myData?.unitSystem ?? "si"
        return (record, record == "si" ? "conventional" : "si")
    }

    private func storedWeight(_ store: RecordStore) throws -> Double {
        let record = try JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any]
        let rows = record?["measurements"] as? [[String: Any]] ?? []
        return try XCTUnwrap(rows.last { $0["metricType"] as? String == "weight" && $0["status"] as? String == "active" }?["value"] as? Double)
    }

    func testAValueIsReadInTheUnitsTheSheetShowedWhenItOpened() async throws {
        let store = try store()
        let (_, other) = otherUnits(store)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        await store.switchUnits(for: weight, to: other).value
        XCTAssertEqual(store.units(for: "weight"), other)
        store.pinScreen()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        store.unpinScreen()
        // The sheet takes kg or lb. Stored weight is in kg.
        XCTAssertEqual(try storedWeight(store), other == "si" ? 80 : 36.287, accuracy: 0.01)
    }

    // Both cloud erase markers are nil on the phone.
    // The pin must check the erase epoch and count before saving.
    func testASheetOpenedBeforeAPhoneEraseCannotSaveIntoTheErasedRecord_US25_AC11g() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        store.pinScreen()
        guard case .erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true }) else { return XCTFail("not erased") }
        let erased = try String(contentsOf: file, encoding: .utf8)
        guard case .refused = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02")) else {
            return XCTFail("the old sheet's value must not land in the erased record")
        }
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), erased, "nothing written")
        store.unpinScreen()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 81, day: "2026-10-02")), "a sheet opened after the erase saves")
    }

    func testAnUploadOpenedBeforeAPhoneEraseIsRefused_US25_AC11g() async throws {
        let store = try store()
        store.pinScreen()
        defer { store.unpinScreen() }
        let opened = store.pinned ?? store.screen
        var drive = try UploadPageTests.Drive(record: store.recordJSON)
        drive.pick(["lab", "letter"])
        drive.read("lab", UploadPageTests.lab(values: UploadPageTests.ldl))
        drive.read("letter", UploadPageTests.letter())
        // Use a real saving state so only the store’s guard can refuse the upload.
        drive.step(UploadAction.saveEvent(promised: try drive.page().reviewed))
        guard case .erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true }) else { return XCTFail("not erased") }
        let erased = try String(contentsOf: file, encoding: .utf8)
        guard case .failure(let refusal) = await store.saveUpload(state: drive.state, originals: [:], read: { _ in nil }, as: opened) else {
            return XCTFail("the old upload's values must not land in the erased record")
        }
        XCTAssertEqual(refusal.message, RecordStore.recordChanged)
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), erased, "nothing written")
        XCTAssertFalse(store.recordJSON.contains("Walk daily"))
    }

    func testTheMasterSwitchClearsEveryChoice() async throws {
        let store = try store()
        let (record, other) = otherUnits(store)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        await store.switchUnits(for: weight, to: other).value
        XCTAssertFalse(store.unitChoices.isEmpty)
        await XCTAssertSaved(await store.apply(.units(other)))
        XCTAssertTrue(store.unitChoices.isEmpty)
        XCTAssertEqual(store.units(for: "weight"), other)
        _ = record
    }

    func testSwitchingBackToTheRecordsUnitsDropsTheChoice() async throws {
        let store = try store()
        let (record, other) = otherUnits(store)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        await store.switchUnits(for: weight, to: other).value
        await store.switchUnits(for: weight, to: record).value
        XCTAssertTrue(store.unitChoices.isEmpty)
    }

    func testAFailedMasterSwitchKeepsEveryChoice() async throws {
        let store = try store()
        let (record, other) = otherUnits(store)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        await store.switchUnits(for: weight, to: other).value
        try FileManager.default.removeItem(at: file)
        try FileManager.default.createDirectory(at: file, withIntermediateDirectories: false)
        guard case .refused = await store.apply(.units(other)) else { return XCTFail("the switch was saved") }
        XCTAssertEqual(store.myData?.unitSystem, record)
        XCTAssertEqual(store.units(for: "weight"), other)
        XCTAssertFalse(store.unitChoices.isEmpty)
    }

    func testAnEraseClearsEveryChoice() async throws {
        let store = try store()
        let (_, other) = otherUnits(store)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        await store.switchUnits(for: weight, to: other).value
        let erased = await store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(erased, .erased(chatErased: true))
        XCTAssertTrue(store.unitChoices.isEmpty)
    }

    func testLpaUnitMenuWritesTheRecordAndATypedValueIsReadInIt() async throws {
        let store = try store()
        await XCTAssertSaved(await store.setLpaUnit("mg/L").value)
        XCTAssertEqual(store.myData?.lpaUnit, "mg/L")
        let onDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
        let profile = try XCTUnwrap(onDisk?["profile"] as? [String: Any])
        XCTAssertEqual(profile["lpaUnit"] as? String, "mg/L")
        XCTAssertNotNil((profile["fieldStamps"] as? [String: Any])?["lpaUnit"], "field-stamped, so it merges per field")
        XCTAssertEqual(store.myData?.bloodTests.first { $0.metric == "lpa" }?.unit, "mg/L")
        await XCTAssertSaved(await store.apply(.add(metric: "lpa", value: 500, day: "2026-10-20"), as: store.screen))
        let lpaHistory = await store.chart(for: "lpa")?.history
        XCTAssertEqual(lpaHistory?.unit, "mg/L")
        XCTAssertEqual(lpaHistory?.rows.first?.value, "500")
        let record = try JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any]
        let lpa = (record?["labValues"] as? [[String: Any]])?.first { $0["core"] as? Bool == true && $0["metricName"] as? String == "lpa" }
        XCTAssertEqual(try XCTUnwrap(lpa?["value"] as? Double), 125, accuracy: 1e-9, "500 mg/L is 125 nmol/L")
        let before = try Data(contentsOf: file)
        await XCTAssertSaved(await store.setLpaUnit("mg/L").value)
        XCTAssertEqual(try Data(contentsOf: file), before)
    }

    func testAnLpaUnitChosenInTheOpenSheetReadsItsValue() async throws {
        let store = try store()
        let row = try XCTUnwrap(store.myData?.bloodTests.first { $0.metric == "lpa" })
        var seen = store.screen
        let sheet = ValueEntrySheet(title: row.label, unit: row.unit, current: nil, asksForDay: true) { _, _ in .saved() }
            .lpaUnits(store, row) { seen = seen.showing(lpaUnit: $0) }
        let choose = try XCTUnwrap(sheet.chooseUnit)
        let refusal = await choose("mg/L")
        XCTAssertNil(refusal)
        XCTAssertEqual(seen.lpaUnit, "mg/L")
        await XCTAssertSaved(await store.apply(.add(metric: "lpa", value: 500, day: "2026-10-20"), as: seen))
        let record = try JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any]
        let lpa = (record?["labValues"] as? [[String: Any]])?.first { $0["core"] as? Bool == true && $0["metricName"] as? String == "lpa" }
        XCTAssertEqual(try XCTUnwrap(lpa?["value"] as? Double), 125, accuracy: 1e-9, "500 mg/L is 125 nmol/L")
    }

    func testAnLpaUnitChoiceHoldsEntryFromTheTap() async throws {
        let store = try store()
        let choosing = store.setLpaUnit("mg/L")
        XCTAssertEqual(store.unitSwitches, 1, "held before the task has run")
        await XCTAssertSaved(await choosing.value)
        XCTAssertEqual(store.unitSwitches, 0)
    }

    func testACorrectionKeepsItsSheetWhenItsScreenMoves() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "lpa", value: 100, day: "2026-10-19")))
        let lpaHistory = await store.chart(for: "lpa")?.history
        let value = try XCTUnwrap(lpaHistory?.rows.first)
        let row = try XCTUnwrap(store.myData?.bloodTests.first { $0.metric == "lpa" })
        let seen = store.screen
        let before = MetricDetailView.Editing.correct(value, row, seen)
        let after = MetricDetailView.Editing.correct(value, row, seen.showing(lpaUnit: "mg/L"))
        XCTAssertEqual(before.id, after.id)
    }

    func testAddingOnAnEmptyPageOpensTheEntrySheet_US58() async throws {
        let store = try store()
        let row = try XCTUnwrap(store.myData?.bloodTests.first { $0.metric == "apob" })
        let read = await store.chart(for: "apob")?.history
        let history = try XCTUnwrap(read)
        XCTAssertTrue(history.rows.isEmpty)
        guard case .add(let shown, let seen) = MetricDetailView.adding(row, in: store) else {
            return XCTFail("Add opens the entry sheet")
        }
        XCTAssertEqual(shown.metric, "apob")
        XCTAssertEqual(seen.units, store.screen.units)
    }

    func testAnLpaValueTypedBeforeItsUnitChangedIsRefusedOnThePhone() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.add(metric: "lpa", value: 100, day: "2026-10-19")))
        let lpaHistory = await store.chart(for: "lpa")?.history
        let rowId = try XCTUnwrap(lpaHistory?.rows.first?.id)
        let before = try XCTUnwrap(store.myData?.lpaUnit)
        let seen = store.screen
        await XCTAssertSaved(await store.applyNow(.lpaUnit(before == "mg/L" ? "nmol/L" : "mg/L")))
        guard case .refused(let message, _) = await store.apply(.add(metric: "lpa", value: 50, day: "2026-10-20"), as: seen) else {
            return XCTFail("a value typed in the old unit must not be read in the new one")
        }
        XCTAssertTrue(message.contains("Close this"), message)
        guard case .refused = await store.apply(.correct(id: rowId, value: 90), as: seen) else { return XCTFail("the correction too") }
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20"), as: seen))
        let refused = await store.chooseLpaUnit("g/L").value
        XCTAssertEqual(refused, "Lp(a) is in nmol/L, mg/dL or mg/L.")
    }

    func testADocumentSaveNeverWritesOverAnEditMadeWhileItRan() async throws {
        let store = try store()
        let before = store.recordJSON
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        let edited = store.recordJSON
        let stale = try await store.commitPhoneDocument(before, over: before)
        XCTAssertFalse(stale)
        XCTAssertEqual(store.recordJSON, edited)
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), edited)
        let current = try await store.commitPhoneDocument(edited, over: edited)
        XCTAssertTrue(current)
    }
}
