import CryptoKit
import XCTest
@testable import HealthRoadmap

final class Vo2MaxBandTableTests: XCTestCase {
    private let checkedCounts = (rows: 24, placements: 181)
    static let tableSHA256 = "2856d47f3531fbc5224fde0d0e0afabeaa9ccaf11cb24a066c33312ea2ef6081"

    private struct Table: Decodable {
        let rows: [RowCase]
        let placements: [Placement]
    }

    private struct RowCase: Decodable {
        let sex: String
        let age: Int
        let row: Vo2MaxBands?
        let title: String?
        let ranges: [Words]?
    }

    private struct Words: Decodable {
        let band: Vo2MaxBand.Key
        let range: String
        let spoken: String
    }

    private struct Placement: Decodable {
        let sex: String
        let age: Int
        let value: Double
        let index: Int
        let fraction: Double
        let shown: Double
        let text: String
        let band: Vo2MaxBand.Key?
    }

    private func table() throws -> Table {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "vo2max-band-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try JSONDecoder().decode(Table.self, from: data)
    }

    func testEveryRowOfTheTable_US56_AC16() throws {
        let table = try table()
        XCTAssertEqual(table.rows.count, checkedCounts.rows, "the table's rows changed: check the Swift against them, then update checkedCounts")
        XCTAssertEqual(table.placements.count, checkedCounts.placements, "the table's placements changed: check the Swift against them, then update checkedCounts")

        var bands: [String: Vo2MaxBands] = [:]
        for entry in table.rows {
            let name = "\(entry.sex) \(entry.age)"
            guard let row = entry.row else {
                XCTAssertNil(entry.title, "no bands, no heading: \(name)")
                continue
            }
            bands[name] = row
            XCTAssertEqual(row.title, entry.title, "title: \(name)")
            let words = try XCTUnwrap(entry.ranges, "ranges: \(name)")
            XCTAssertEqual(row.present.map(\.band), words.map(\.band), "bands: \(name)")
            for (band, expected) in zip(row.present, words) {
                XCTAssertEqual(row.range(band), expected.range, "range: \(name) \(band.band)")
                XCTAssertEqual(row.spoken(band), expected.spoken, "spoken: \(name) \(band.band)")
            }
        }

        for entry in table.placements {
            let name = "\(entry.sex) \(entry.age) at \(entry.value)"
            let row = try XCTUnwrap(bands["\(entry.sex) \(entry.age)"], "no row for \(name)")
            XCTAssertEqual(Vo2MaxBands.shown(entry.value), entry.shown, "shown: \(name)")
            XCTAssertEqual(LiveMetric.vo2Max.text(entry.value), entry.text, "text: \(name)")
            let position = try XCTUnwrap(row.position(entry.value))
            XCTAssertEqual(position.index, entry.index, name)
            XCTAssertEqual(position.fraction, entry.fraction, accuracy: 1e-12, name)
            XCTAssertEqual(position.band.band, entry.band, name)
            XCTAssertEqual(row.band(entry.value)?.band, entry.band, "band: \(name)")
        }
    }
}
