import XCTest
@testable import HealthRoadmap

@MainActor
final class InputFeedbackTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Input Feedback \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private func store() throws -> RecordStore {
        try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
    }

    private func pressureRows(_ store: RecordStore) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any])
        return (record["measurements"] as? [[String: Any]] ?? []).filter { ["systolic_bp", "diastolic_bp"].contains($0["metricType"] as? String) }
    }

    func testACorrectionOpensOnTheSavedPairAndANewReadingEmpty_US03_AC14() {
        let saved = MetricHistory.Row(id: "r", value: "128/82", day: "2026-10-20", status: "active", current: true, correction: false, systolic: "128", diastolic: "82")
        let opened = BloodPressureSheet.start(saved)
        XCTAssertEqual(opened.systolic, "128")
        XCTAssertEqual(opened.diastolic, "82")
        XCTAssertNotNil(BloodPressureSheet.pair(systolic: "135", diastolic: opened.diastolic), "one number changed is a pair Save sends")
        let new = BloodPressureSheet.start(nil)
        XCTAssertEqual(new.systolic, "")
        XCTAssertEqual(new.diastolic, "")
        XCTAssertNil(BloodPressureSheet.pair(systolic: new.systolic, diastolic: new.diastolic), "Save waits for both numbers")
    }

    func testChangingOneNumberSavesBothAgain_US03_AC14() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 128, diastolic: 82, day: "2026-10-20", replace: false)))
        let before = try pressureRows(store)
        let chart = await store.chart(for: MyData.bloodPressure)
        let row = try XCTUnwrap(chart?.history.rows.first { $0.isActive && $0.day == "2026-10-20" })
        let opened = BloodPressureSheet.start(row)
        let pair = try XCTUnwrap(BloodPressureSheet.pair(systolic: "135", diastolic: opened.diastolic))
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: pair.systolic, diastolic: pair.diastolic, day: row.day, replace: true, seenIds: row.pairIds ?? [])))

        let after = try pressureRows(store)
        XCTAssertEqual(after.count, before.count + 2, "one new row for each number (US-03 AC13)")
        XCTAssertEqual(Set(after.filter { $0["status"] as? String == "active" }.compactMap { $0["createdAt"] as? String }).count, 1, "with one time stamp")
        let diastolic = after.filter { $0["metricType"] as? String == "diastolic_bp" }
        XCTAssertEqual(diastolic.compactMap { $0["value"] as? Double }, [82, 82])
        XCTAssertEqual(diastolic.compactMap { $0["status"] as? String }, ["entered-in-error", "active"])
        let systolic = after.filter { $0["metricType"] as? String == "systolic_bp" }
        XCTAssertEqual(systolic.filter { $0["status"] as? String == "active" }.compactMap { $0["value"] as? Double }, [135])
        XCTAssertEqual(systolic.filter { $0["status"] as? String == "entered-in-error" }.compactMap { $0["value"] as? Double }, [128])
    }

    func testAHalfLeftAsShownKeepsItsStoredValue_US03_AC14() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 128.4, diastolic: 82, day: "2026-10-20", replace: false)))
        let chart = await store.chart(for: MyData.bloodPressure)
        let row = try XCTUnwrap(chart?.history.rows.first { $0.isActive && $0.day == "2026-10-20" })
        let opened = BloodPressureSheet.start(row)
        XCTAssertEqual(opened.systolic, "128", "printed as the row prints it")
        let pair = try XCTUnwrap(BloodPressureSheet.pair(systolic: opened.systolic, diastolic: "85", opened: row))
        XCTAssertEqual(pair.systolic, 128.4, "the systolic as stored, not as printed")
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: pair.systolic, diastolic: pair.diastolic, day: row.day, replace: true, seenIds: row.pairIds ?? [])))

        let systolic = try pressureRows(store).filter { $0["metricType"] as? String == "systolic_bp" }
        XCTAssertEqual(systolic.compactMap { $0["value"] as? Double }, [128.4, 128.4], "saved again as stored, never rounded")
        XCTAssertEqual(systolic.compactMap { $0["status"] as? String }, ["entered-in-error", "active"])
        let diastolic = try pressureRows(store).filter { $0["metricType"] as? String == "diastolic_bp" && $0["status"] as? String == "active" }
        XCTAssertEqual(diastolic.compactMap { $0["value"] as? Double }, [85])

        let again = await store.chart(for: MyData.bloodPressure)
        let next = try XCTUnwrap(again?.history.rows.first { $0.isActive && $0.day == "2026-10-20" })
        let typed = try XCTUnwrap(BloodPressureSheet.pair(systolic: "129", diastolic: BloodPressureSheet.start(next).diastolic, opened: next))
        XCTAssertEqual(typed.systolic, 129)
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: typed.systolic, diastolic: typed.diastolic, day: next.day, replace: true, seenIds: next.pairIds ?? [])))
        let corrected = try pressureRows(store).filter { $0["metricType"] as? String == "systolic_bp" }
        XCTAssertEqual(corrected.filter { $0["status"] as? String == "active" }.compactMap { $0["value"] as? Double }, [129])
        XCTAssertEqual(corrected.filter { $0["status"] as? String == "entered-in-error" }.compactMap { $0["value"] as? Double }, [128.4, 128.4])
    }

    func testAnUntouchedCorrectionWritesNoRow_US03_AC14() async throws {
        let store = try store()
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 128.4, diastolic: 82, day: "2026-10-20", replace: false)))
        let before = try pressureRows(store)
        let chart = await store.chart(for: MyData.bloodPressure)
        let row = try XCTUnwrap(chart?.history.rows.first { $0.isActive && $0.day == "2026-10-20" })
        let opened = BloodPressureSheet.start(row)
        let pair = try XCTUnwrap(BloodPressureSheet.pair(systolic: opened.systolic, diastolic: opened.diastolic, opened: row))
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: pair.systolic, diastolic: pair.diastolic, day: row.day, replace: true, seenIds: row.pairIds ?? [])))
        XCTAssertEqual(try pressureRows(store).count, before.count, "no row written")
    }

    func testAOneHalfRowOpensWithAnEmptyBox_US03_AC14() {
        let row = MetricHistory.Row(id: "r", value: "130/–", day: "2026-10-20", status: "active", current: false, correction: false, systolic: "130", diastolic: nil, systolicValue: 130.4, diastolicValue: nil)
        let opened = BloodPressureSheet.start(row)
        XCTAssertEqual(opened.systolic, "130")
        XCTAssertEqual(opened.diastolic, "")
        XCTAssertNil(BloodPressureSheet.pair(systolic: opened.systolic, diastolic: opened.diastolic, opened: row), "Save waits for the other half")
        let pair = BloodPressureSheet.pair(systolic: opened.systolic, diastolic: "80", opened: row)
        XCTAssertEqual(pair?.systolic, 130.4, "the stored half as stored")
        XCTAssertEqual(pair?.diastolic, 80)
    }

    func testAnOlderEnginesPayloadReads_US03_AC14_US02_AC19() throws {
        let range = try JSONDecoder().decode(MyData.InputRange.self, from: Data(#"{"min": 40, "max": 200}"#.utf8))
        XCTAssertNil(range.above)
        XCTAssertNil(range.below)
        XCTAssertNil(range.minExclusive)
        XCTAssertNil(range.refusal(250), "no words, no line while typing")
        let row = try JSONDecoder().decode(MetricHistory.Row.self, from: Data(#"{"id": "r", "value": "128/82", "day": "2026-10-20", "status": "active", "current": true, "correction": false, "systolic": "128", "diastolic": "82"}"#.utf8))
        XCTAssertNil(row.systolicValue)
        XCTAssertNil(row.diastolicValue)
        XCTAssertEqual(BloodPressureSheet.pair(systolic: "128", diastolic: "82", opened: row)?.systolic, 128, "sent as printed")
    }

    func testAnExclusiveBottomRefusesTheBottomItself_US02_AC19() throws {
        let store = try store()
        let ldl = try XCTUnwrap(store.inputRange(for: "ldl", in: "si"))
        XCTAssertEqual(ldl.minExclusive, true)
        XCTAssertEqual(ldl.refusal(0), "Must be above 0 mmol/L")
        XCTAssertNil(ldl.refusal(0.1))
        XCTAssertEqual(ValueEntrySheet.footer(nil, text: "0", range: ldl, editing: true), "Must be above 0 mmol/L")
    }

    func testTheRangeWordsShowWhileTyping_US02_AC19() throws {
        let store = try store()
        let waist = try XCTUnwrap(store.inputRange(for: "waist", in: "si"))
        let footer = { (text: String, editing: Bool) in ValueEntrySheet.footer(nil, text: text, range: waist, editing: editing) }
        XCTAssertEqual(footer("250", true), "Max 200 cm", "past the top: at once, while typing")
        XCTAssertEqual(footer("3", true), "Min 40 cm", "no digit can bring 3 in: at once")
        XCTAssertNil(footer("4", true), "4 may become 40 to 49: it waits while the box is typed in")
        XCTAssertEqual(footer("4", false), "Min 40 cm", "and shows once the box is left")
        XCTAssertNil(footer("80", true))
        XCTAssertNil(footer("", false))
        XCTAssertEqual(store.inputRange(for: "weight", in: "si")?.refusal(400), "Max 300 kg")
    }

    func testARefusalAndACommaQuestionComeFirst_US02_AC19() throws {
        let store = try store()
        let waist = try XCTUnwrap(store.inputRange(for: "waist", in: "si"))
        XCTAssertEqual(ValueEntrySheet.footer("Not saved.", text: "250", range: waist, editing: true), "Not saved.")
        XCTAssertEqual(ValueEntrySheet.footer(nil, text: "1,234,567", range: nil, editing: true), "Type the number without commas.")
    }

    func testNoWordsNoLine_US02_AC19() throws {
        let store = try store()
        let height = try XCTUnwrap(store.inputRange(for: "height", in: "si"))
        XCTAssertNil(height.above)
        XCTAssertNil(ValueEntrySheet.footer(nil, text: "400", range: height, editing: false))
        let older = MyData.InputRange(min: 40, max: 200)
        XCTAssertNil(ValueEntrySheet.footer(nil, text: "250", range: older, editing: false))
    }
}
