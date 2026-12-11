import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC17 and US-62 AC8 (the US-25 AC43 pattern): the phone's range picker (`ChartRange`) and printed days
/// (`DayText`) answer every row of the table health-core states the rule in
/// (packages/health-core/src/__fixtures__/chart-days-cases.json, made by chart-days-cases.test.ts from
/// chart-days.ts and copied here by ios/scripts/build-engine.mjs). An unknown range fails, and so do row counts
/// and a table hash other than the ones checked here, so a changed table never passes unread;
/// chart-days-cases.test.ts checks the same hash in CI. Every zone and language is the row's, so the answer is
/// the same whatever zone the test runs in (run it in UTC and in Pacific/Auckland). A `when` of null is the
/// short date, checked against `DayText.short` in the test's language.
final class ChartDaysTableTests: XCTestCase {
    /// Rows of each section this replay was checked against; a table with more or fewer fails.
    private let checkedCounts = ["ranges": 4, "starts": 32, "openings": 11, "localDays": 20, "whens": 50, "days": 27, "months": 21]
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the Swift against each changed row, then update this pin.
    static let tableSHA256 = "ad76d0557603584c7addfd63713b54842c98e0f6eafe10c07be4d119bfee02f2"

    private struct Table: Decodable {
        let ranges: [RangeWords]
        let starts: [Start]
        let openings: [Opening]
        let localDays: [LocalDay]
        let whens: [When]
        let days: [Day]
        let months: [Month]
    }
    private struct RangeWords: Decodable { let range: String; let spoken: String }
    private struct Start: Decodable { let range: String; let last: String; let start: String }
    private struct Opening: Decodable { let days: [String]; let opening: String }
    private struct LocalDay: Decodable { let moment: String; let timeZone: String; let day: String }
    private struct When: Decodable { let day: String; let now: String; let timeZone: String; let when: String? }
    private struct Day: Decodable { let locale: String; let day: String; let short: String; let monthYear: String }
    private struct Month: Decodable { let locale: String; let month: String; let long: String }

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
            let said = DayText.when(day: entry.day, now: try moment(entry.now), calendar: try calendar(entry.timeZone))
            XCTAssertEqual(said, entry.when ?? DayText.short(entry.day), "when: \(entry.day) at \(entry.now) in \(entry.timeZone)")
        }

        for entry in table.days {
            let locale = Locale(identifier: entry.locale)
            XCTAssertEqual(DayText.short(entry.day, locale: locale), entry.short, "short: \(entry.day) in \(entry.locale)")
            XCTAssertEqual(DayText.monthYear(entry.day, locale: locale), entry.monthYear, "monthYear: \(entry.day) in \(entry.locale)")
        }

        for entry in table.months {
            XCTAssertEqual(DayText.month(entry.month, locale: Locale(identifier: entry.locale)), entry.long, "month: \(entry.month) in \(entry.locale)")
        }
    }
}
