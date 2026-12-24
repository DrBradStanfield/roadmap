import CryptoKit
import XCTest
@testable import HealthRoadmap

final class MonthPickerSheetTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCount = 8
    static let tableSHA256 = "88292e578f22c50c3291ec4afa63af900f6a96950015307ad4d225f2aa292724"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "screening-month-choices-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    func testEveryRowOfTheTable_US06_AC34() throws {
        let cases = try XCTUnwrap(try table()["cases"] as? [Row])
        XCTAssertEqual(cases.count, checkedCount, "the table changed: check the Swift against it, then update checkedCount")
        for entry in cases {
            let name = entry["name"] as? String ?? "?"
            let future = try XCTUnwrap(entry["when"] as? String) == "future"
            let stored = try XCTUnwrap(entry["stored"] as? String)
            let min = try XCTUnwrap(entry["min"] as? String)
            let window = try XCTUnwrap(entry["months"] as? [String])
            let extra = entry["extra"] as? String
            let choices = MonthPickerSheet.choices(months: try XCTUnwrap(entry["all"] as? [String]), min: min.isEmpty ? nil : min,
                                                   future: future, stored: stored)
            XCTAssertEqual(choices.offered, (extra.map { [$0] } ?? []) + (future ? window : window.reversed()), name)
            XCTAssertEqual(choices.selected, stored.isEmpty ? choices.offered.first : stored, name)
            XCTAssertEqual(MonthPickerSheet.write(picked: choices.selected, stored: stored), stored.isEmpty ? choices.offered.first : nil, name)
            if let other = choices.offered.first(where: { $0 != stored }) {
                XCTAssertEqual(MonthPickerSheet.write(picked: other, stored: stored), other, name)
            }
            if let extra {
                XCTAssertEqual(DayText.month(extra, locale: Locale(identifier: "en_GB")), entry["label"] as? String, name)
            }
        }
    }

    func testNotADateReadsAsStored() {
        for text in ["2024-03-32", "2024-13", "2024-3-15", "2019", "not a month"] {
            XCTAssertEqual(DayText.month(text, locale: Locale(identifier: "en_GB")), text)
        }
        XCTAssertEqual(DayText.month("2026-11", locale: Locale(identifier: "en_GB")), "November 2026")
    }
}
