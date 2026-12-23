import CryptoKit
import XCTest
@testable import HealthRoadmap

final class AppleHealthDisplayTableTests: XCTestCase {
    static let tableSHA256 = "717bb0aa2111ca0959ae6c342b60662ebe729359a8230115012b5aba62a08743"

    private struct Table: Decodable {
        struct Number: Decodable {
            let key: LiveMetric
            let value: Double
            let text: String
        }
        struct Duration: Decodable {
            let minutes: Double
            let text: String?
        }
        struct Trend: Decodable {
            let ages: [Int]
            let selected: [Double]
        }
        let numbers: [Number]
        let durations: [Duration]
        let trends: [Trend]
    }

    func testCardCases_US56_AC6_AC9_AC14_US81_AC8() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "apple-health-display-cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let table = try JSONDecoder().decode(Table.self, from: data)
        XCTAssertEqual(table.numbers.count, 9)
        XCTAssertEqual(table.durations.count, 6)
        XCTAssertEqual(table.trends.count, 16)
        for row in table.numbers {
            XCTAssertEqual("\(row.key.text(row.value)) \(row.key.unit)", row.text)
        }
        for row in table.durations {
            let text = LiveMetric.sleep.text(row.minutes * 60)
            if row.minutes == 0 {
                XCTAssertNil(row.text)
                XCTAssertEqual(text, "0 min")
            } else {
                XCTAssertEqual(text, try XCTUnwrap(row.text))
            }
        }
        let calendar = Calendar(identifier: .gregorian)
        let today = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 4, day: 1)))
        for row in table.trends {
            let held = try row.ages.map { age in
                (day: try XCTUnwrap(calendar.date(byAdding: .day, value: -age, to: today)), value: Double(age))
            }
            XCTAssertEqual(LiveMaths.trend(held, today: today, calendar: calendar), row.selected, "\(row.ages)")
        }
    }
}
