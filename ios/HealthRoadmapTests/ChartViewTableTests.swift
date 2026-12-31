import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-83 AC4: the chart's window, finger, labels and room are health-core's. The table counts days; the app counts seconds.
final class ChartViewTableTests: XCTestCase {
    /// chart-view-cases.test.ts checks this hash in CI.
    static let tableSHA256 = "319744b1317ae07124bbf2a54f7bacfa9a33efdbcb02505472a7f1c6e3669ed2"

    private struct Table: Decodable {
        let days: [Double]
        let lengths: [Length]
        let held: [Held]
        let labels: [Label]
        let room: [Room]
    }
    private struct Length: Decodable { let window: Double; let length: Double }
    private struct Held: Decodable { let at: Double; let start: Double; let window: Double; let day: Double? }
    private struct Label: Decodable { let day: Double; let start: Double; let length: Double; let shown: Bool }
    private struct Room: Decodable { let values: [Double]; let room: [Double]? }

    func testEveryRowOfTheTable_US83_AC4() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chart-view-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        let table = try JSONDecoder().decode(Table.self, from: data)
        let day = { (count: Double) in Date(timeIntervalSince1970: count * 86_400) }
        XCTAssertFalse([table.lengths.isEmpty, table.held.isEmpty, table.labels.isEmpty, table.room.isEmpty].contains(true))

        for row in table.lengths { XCTAssertEqual(MetricChart.visibleLength(window: row.window * 86_400), row.length * 86_400, accuracy: 0.001, "\(row.window)") }
        for row in table.held {
            let inView = MetricChart.inView(table.days.map(day), scrolledTo: day(row.start), window: row.window * 86_400)
            XCTAssertEqual(ChartRange.nearest(to: day(row.at), in: inView, by: \.self), row.day.map(day), "\(row)")
        }
        for row in table.labels { XCTAssertEqual(ChartRange.labels(day(row.day), from: day(row.start), length: row.length * 86_400), row.shown, "\(row)") }
        for row in table.room {
            let room = MetricChart.roomy(row.values)
            XCTAssertEqual(room == nil, row.room == nil, "\(row)")
            for (drawn, given) in zip(room ?? [], row.room ?? []) { XCTAssertEqual(drawn, given, accuracy: 1e-9, "\(row)") }
        }
    }
}
