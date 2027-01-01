import CryptoKit
import XCTest
@testable import HealthRoadmap

/// A null `when` means the short date in the test's language.
final class ChartDaysTableTests: XCTestCase {
    private let checkedCounts = ["days": 27, "localDays": 20, "whens": 50, "ranges": 4, "starts": 32, "openings": 11]
    /// chart-days-cases.test.ts checks this hash in CI.
    static let tableSHA256 = "8b7e4ace01c3e87c61b6e36a1d0055de199135edbe24b12cc8f361ef1c44f0f4"

    private struct Table: Decodable {
        let ranges: [RangeWords]
        let starts: [Start]
        let openings: [Opening]
        let localDays: [LocalDay]
        let whens: [When]
        let days: [Day]
    }
    private struct RangeWords: Decodable { let range: String; let spoken: String }
    private struct Start: Decodable { let range: String; let last: String; let start: String }
    private struct Opening: Decodable { let days: [String]; let opening: String }
    private struct LocalDay: Decodable { let moment: String; let timeZone: String; let day: String }
    private struct When: Decodable { let day: String; let now: String; let timeZone: String; let when: String? }
    private struct Day: Decodable { let locale: String; let day: String; let short: String; let monthYear: String }

    private func table() throws -> (Table, [String: Any]) {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chart-days-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return (try JSONDecoder().decode(Table.self, from: data), try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any]))
    }

    private func range(_ name: String) throws -> ChartRange {
        try XCTUnwrap(ChartRange(rawValue: name), "an unknown range \(name)")
    }

    private func calendar(_ zone: String) throws -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: zone), "zone \(zone)")
        return calendar
    }

    private func moment(_ text: String) throws -> Date {
        try Date(text, strategy: Date.ISO8601FormatStyle())
    }

    func testEveryRowOfTheTable_US25_AC17() throws {
        let (table, raw) = try table()
        for (section, count) in checkedCounts {
            XCTAssertEqual((raw[section] as? [Any])?.count, count, "the table's \(section) changed: check the Swift against it, then update checkedCounts")
        }

        XCTAssertEqual(table.ranges.map(\.range), ChartRange.allCases.map(\.rawValue), "the picker's ranges, in order")
        for entry in table.ranges { XCTAssertEqual(try range(entry.range).spoken, entry.spoken, "spoken: \(entry.range)") }

        for entry in table.starts {
            let last = try XCTUnwrap(DayText.date(entry.last), "a day: \(entry.last)")
            XCTAssertEqual(DayText.iso(try range(entry.range).start(ending: last), calendar: DayText.utc), entry.start, "start: \(entry.range) ending \(entry.last)")
        }

        for entry in table.openings {
            let days = try entry.days.map { try XCTUnwrap(DayText.date($0), "a day: \($0)") }
            XCTAssertEqual(ChartRange.opening(for: days).rawValue, try range(entry.opening).rawValue, "opening: \(entry.days)")
        }

        for entry in table.localDays {
            XCTAssertEqual(DayText.iso(try moment(entry.moment), calendar: try calendar(entry.timeZone)), entry.day, "day: \(entry.moment) in \(entry.timeZone)")
        }

        for entry in table.whens {
            let said = DayText.when(day: entry.day, now: try moment(entry.now), calendar: try calendar(entry.timeZone), words: .packaged)
            XCTAssertEqual(said, entry.when ?? DayText.short(entry.day), "when: \(entry.day) at \(entry.now) in \(entry.timeZone)")
        }

        for entry in table.days {
            let locale = Locale(identifier: entry.locale)
            XCTAssertEqual(DayText.short(entry.day, locale: locale), entry.short, "short: \(entry.day) in \(entry.locale)")
            XCTAssertEqual(DayText.monthYear(entry.day, locale: locale), entry.monthYear, "monthYear: \(entry.day) in \(entry.locale)")
        }
    }
}
