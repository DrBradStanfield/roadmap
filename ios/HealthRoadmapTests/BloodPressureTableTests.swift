import CryptoKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class BloodPressureTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCount = 32
    // Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "2181faca603276ab4a347aac77802e47826914c1885a66faadf37b0324a747a2"

    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Pressure Table \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    private func ranges() throws -> BloodPressureSheet.Ranges {
        let store = try store()
        return BloodPressureSheet.Ranges(systolic: try XCTUnwrap(store.inputRange(for: "systolic_bp", in: "si")),
                                         diastolic: try XCTUnwrap(store.inputRange(for: "diastolic_bp", in: "si")))
    }

    private func store() throws -> RecordStore {
        try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
    }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "pressure-correction-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    // The saved pair a correction opened on, nil for a new reading.
    private func opened(_ value: Any?) throws -> MetricHistory.Row? {
        guard let pair = value as? Row else { return nil }
        return MetricHistory.Row(id: "r", value: "", day: "2026-10-20", status: "active", current: true, correction: false,
                                 systolic: pair["systolic"] as? String, diastolic: pair["diastolic"] as? String,
                                 systolicValue: pair["systolicValue"] as? Double, diastolicValue: pair["diastolicValue"] as? Double)
    }

    private func pair(_ value: Any?) throws -> [Double]? {
        guard let pair = value as? Row else { return nil }
        return [try XCTUnwrap(pair["systolic"] as? Double), try XCTUnwrap(pair["diastolic"] as? Double)]
    }

    func testEveryRowOfTheTable_US03_AC14() throws {
        let cases = try XCTUnwrap(try table()["cases"] as? [Row])
        XCTAssertEqual(cases.count, checkedCount, "the table changed: check the Swift against it, then update checkedCount")
        let ranges = try ranges()
        for entry in cases {
            let name = entry["name"] as? String ?? "?"
            XCTAssertFalse(entry.keys.contains("phone"), "one rule: no row holds a phone answer of its own")
            let systolic = try XCTUnwrap(entry["systolic"] as? String), diastolic = try XCTUnwrap(entry["diastolic"] as? String)
            let sent = BloodPressureSheet.pair(systolic: systolic, diastolic: diastolic, opened: try opened(entry["opened"]), ranges: ranges)
            XCTAssertEqual(sent.map { [$0.systolic, $0.diastolic] }, try pair(entry["sent"]), name)
        }
    }

    func testABadPairShowsItsWordsAtTheBoxes_US03_AC14() throws {
        let ranges = try ranges()
        let line = { (s: String, d: String, editing: BloodPressureSheet.Field?) in
            BloodPressureSheet.boxError(systolic: s, diastolic: d, ranges: ranges, editing: editing)
        }
        XCTAssertEqual(line("400", "0", nil), ranges.systolic?.refusal(400), "the top's range words first")
        XCTAssertEqual(line("400", "0", nil), "Max 250 mmHg")
        XCTAssertEqual(line("120", "0", nil), ranges.diastolic?.refusal(0))
        XCTAssertNotNil(line("120", "0", nil))
        XCTAssertEqual(line("80", "120", nil), "The top number (systolic) must be higher than the bottom number (diastolic).")
        XCTAssertEqual(line("120", "120", .diastolic), BloodPressureSheet.pressureOrder, "equal halves are the wrong way up")
        XCTAssertNil(line("1", "", .systolic), "\"1\" may become 120: it waits while the box is typed in")
        XCTAssertNotNil(line("1", "", nil), "and shows once the box is left")
        XCTAssertNil(line("120", "80", .diastolic))
        XCTAssertEqual(line("120", "15", .diastolic), "Min 40 mmHg", "only 150 fits the range, and it is not below 120: shown at once")
        XCTAssertNil(line("200", "15", .diastolic), "150 would do under 200: it waits")
        XCTAssertNil(line("120", "4", .diastolic), "40 to 49 would do under 120: it waits")
        XCTAssertNil(line("2", "", .systolic), "no other half yet: it waits as before")
        XCTAssertNil(line("", "", .systolic))
        for (s, d) in [("400", "0"), ("120", "0"), ("80", "120"), ("120", "120")] {
            XCTAssertNil(BloodPressureSheet.pair(systolic: s, diastolic: d, ranges: ranges), "Save waits: \(s)/\(d)")
        }
    }

    func testTheOrderLineWaitsWhileMoreDigitsCouldFixIt_US03_AC14() throws {
        let order = BloodPressureSheet.pressureOrder
        for ranges in [try ranges(), BloodPressureSheet.Ranges()] {
            let line = { (s: String, d: String, editing: BloodPressureSheet.Field?) in
                BloodPressureSheet.boxError(systolic: s, diastolic: d, ranges: ranges, editing: editing)
            }
            let older = ranges.systolic == nil ? " (no ranges)" : ""
            for top in ["1", "12", "13", "9"] { XCTAssertNil(line(top, "80", .systolic), "\(top) over 80 may become 1xx or 9x\(older)") }
            XCTAssertNil(line("2", "150", .systolic), "200 to 250 would do over 150\(older)")
            XCTAssertEqual(line("100", "120", .systolic), order, "no digit after 100 stays in range\(older)")
            XCTAssertEqual(line("120", "130", .diastolic), order, "a longer bottom number only grows\(older)")
            XCTAssertEqual(line("1", "80", nil), ranges.systolic == nil ? order : "Min 60 mmHg", "shown once the box is left\(older)")
        }
    }

    func testArabicIndicDigitsWaitAsAsciiDo_US03_AC14() throws {
        let ranges = try ranges()
        let line = { (s: String, d: String, editing: BloodPressureSheet.Field?) in
            BloodPressureSheet.boxError(systolic: s, diastolic: d, ranges: ranges, editing: editing)
        }
        XCTAssertNil(line("\u{0661}", "80", .systolic), "١ may become ١٢٠")
        XCTAssertNil(line("\u{0661}\u{0662}\u{0660}", "80", .systolic))
        XCTAssertEqual(BloodPressureSheet.pair(systolic: "\u{0661}\u{0662}\u{0660}", diastolic: "80", ranges: ranges).map { [$0.systolic, $0.diastolic] }, [120, 80])
        XCTAssertNil(line("120", "\u{0668}", .diastolic), "٨ may become ٨٠")
        XCTAssertNil(line("120", "\u{0668}\u{0660}", .diastolic))
        XCTAssertEqual(line("120", "\u{0668}", nil), "Min 40 mmHg", "shown once the box is left")
    }

    func testAZeroEndsTheWait_US03_AC14() throws {
        let ranges = try ranges()
        for zero in ["0", "00", "000"] {
            XCTAssertFalse(BloodPressureSheet.stillSaves(zero, range: ranges.systolic, other: 80, top: true), zero)
            XCTAssertFalse(BloodPressureSheet.stillSaves(zero, range: nil, other: 120, top: false), zero)
            XCTAssertEqual(BloodPressureSheet.boxError(systolic: zero, diastolic: "80", ranges: ranges, editing: .systolic), "Min 60 mmHg", zero)
            XCTAssertEqual(BloodPressureSheet.boxError(systolic: "120", diastolic: zero, ranges: ranges, editing: .diastolic), "Min 40 mmHg", zero)
        }
    }

    func testAFullBoxShowsItsWordsAtOnce_US03_AC17() throws {
        let ranges = try ranges()
        for top in ["01", "012", "001", "025"] {
            XCTAssertEqual(BloodPressureSheet.boxError(systolic: top, diastolic: "80", ranges: ranges, editing: .systolic), "Min 60 mmHg", top)
        }
        XCTAssertEqual(BloodPressureSheet.boxError(systolic: "200", diastolic: "015", ranges: ranges, editing: .diastolic), "Min 40 mmHg")
        XCTAssertNil(BloodPressureSheet.boxError(systolic: "200", diastolic: "15", ranges: ranges, editing: .diastolic), "15 may still become 150")
    }

    func testTheOrderHoldsForThePairSent_US03_AC14() throws {
        let ranges = try ranges()
        let close = try XCTUnwrap(try opened(["systolic": "81", "diastolic": "80", "systolicValue": 80.6, "diastolicValue": 80.4]))
        XCTAssertEqual(BloodPressureSheet.pair(systolic: "81", diastolic: "80", opened: close, ranges: ranges).map { [$0.systolic, $0.diastolic] }, [80.6, 80.4])
        let equal = try XCTUnwrap(try opened(["systolic": "81", "diastolic": "80", "systolicValue": 80.4, "diastolicValue": 80.4]))
        XCTAssertNil(BloodPressureSheet.pair(systolic: "81", diastolic: "80", opened: equal, ranges: ranges))
        XCTAssertEqual(BloodPressureSheet.boxError(systolic: "81", diastolic: "80", opened: equal, ranges: ranges, editing: nil), BloodPressureSheet.pressureOrder)
    }

    func testTheSheetReadsItsBoxesWithTheStoresRanges_US03_AC14() throws {
        let store = try store()
        let out = BloodPressureSheet.boxes(store, systolic: "400", diastolic: "80", opened: nil, editing: nil)
        XCTAssertNil(out.pair)
        XCTAssertEqual(out.line, "Max 250 mmHg")
        let fine = BloodPressureSheet.boxes(store, systolic: "120", diastolic: "80", opened: nil, editing: nil)
        XCTAssertEqual(fine.pair.map { [$0.systolic, $0.diastolic] }, [120, 80])
        XCTAssertNil(fine.line)
    }
}
