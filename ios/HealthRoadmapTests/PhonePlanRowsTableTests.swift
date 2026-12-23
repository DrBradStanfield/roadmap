import CryptoKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class PhonePlanRowsTableTests: XCTestCase {
    private let checkedCases = 37
    /// After regenerating the table, check the phone against each changed case, then update this pin.
    /// The generator checks the same hash in CI.
    static let tableSHA256 = "3c204fca0eb5dd2147b5ebe195ed4d608ad583f225af310f9563a566c126d0a9"

    private struct Table: Decodable {
        let now: String
        let cases: [Case]
    }

    private struct Case: Decodable {
        let name: String
        let record: String
        let weightTarget: String?
        let cholesterol: [String]
        let egfrOpens: String?
        let labs: [String]
        let tilePages: [String: [String]]
    }

    private func table() throws -> Table {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "phone-plan-rows-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the phone against each changed case, then update tableSHA256")
        return try JSONDecoder().decode(Table.self, from: data)
    }

    private func cholesterol(_ page: HealthPage) -> [String] { page.lipids.map(\.id) }

    private func nonHdlOpens(_ page: HealthPage) -> String? {
        page.lipids.compactMap { (lipid: HealthPage.Lipid) -> String? in if case .nonHdl(_, let opens) = lipid { opens.id } else { nil } }.first
    }

    private func tilePages(_ page: HealthPage, _ data: MyData) -> [String: [String]] {
        Dictionary(data.rows.map(\.id).compactMap { id -> (String, [String])? in
            let keys: [String] = data.tileKeys(for: id).compactMap { page.tiles[$0]?.key }
            return keys.isEmpty ? nil : (id, keys)
        }, uniquingKeysWith: { first, _ in first })
    }

    func testEveryCaseOfTheTable() throws {
        let table = try table()
        XCTAssertEqual(table.cases.count, checkedCases, "the table's cases changed: check the phone against them, then update checkedCases")
        let now = try Date(table.now, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        let engine = try HealthEngine()
        for row in table.cases {
            let shown = try engine.blocking { try $0.screen(recordJSON: row.record, now: now, deviceId: "phone-plan-rows") }
            let page = HealthPage(data: shown.myData, plan: shown.plan, layout: shown.topics, whtr: nil)
            XCTAssertEqual(page.weightTarget, row.weightTarget, "\(row.name): weight's line")
            XCTAssertEqual(cholesterol(page), row.cholesterol, "\(row.name): the cholesterol rows")
            XCTAssertEqual(nonHdlOpens(page), row.cholesterol.contains("nonHdl") ? "total_cholesterol" : nil, "\(row.name): the row non-HDL opens")
            XCTAssertEqual(page.egfr?.page.id, row.egfrOpens, "\(row.name): the page the eGFR row opens")
            XCTAssertEqual(page.labs.map(\.id), row.labs, "\(row.name): the lab tests listed")
            XCTAssertEqual(tilePages(page, shown.myData), row.tilePages, "\(row.name): the tiles on each page")
        }
    }
}
