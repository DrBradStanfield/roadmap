import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-56 AC8 and AC16 (the US-25 AC43 pattern): the phone's VO2 max bands (`Vo2MaxBands`) answer every row
/// of the table health-core states the rule in (packages/health-core/src/__fixtures__/vo2max-band-cases.json,
/// made by vo2max-band-cases.test.ts from vo2max-band-place.ts and copied here by ios/scripts/build-engine.mjs).
/// `rows`: the engine's row for a sex and an age, decoded as the app decodes it, against `title`, `range` and
/// `spoken`. `placements`: a value against `shown`, `LiveMetric.vo2Max.text` and `band`. An unknown band fails
/// the decode, and so do row counts and a table hash other than the ones checked here, so a changed table never
/// passes unread; vo2max-band-cases.test.ts checks the same hash in CI. The text is checked in the test's
/// language (a point for the decimal).
final class Vo2MaxBandTableTests: XCTestCase {
    /// Rows of each section this replay was checked against; a table with more or fewer fails.
    private let checkedCounts = (rows: 24, placements: 181)
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the Swift against each changed row, then update this pin.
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
