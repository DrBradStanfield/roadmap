import CryptoKit
import XCTest
@testable import HealthRoadmap

/// Lead SH-PLANROWS: what My health builds from the plan (`HealthPage`: weight's BMI line, the cholesterol
/// rows with non-HDL in its place, the page the eGFR row opens and the lab tests listed; the tiles each
/// row's page shows) equals every case of the table (packages/health-core/src/__fixtures__/
/// phone-plan-rows-cases.json, made by ios/engine/phone-plan-rows-cases.test.ts and copied here by
/// ios/scripts/build-engine.mjs). Each case's record is drawn from the engine's screen answer at the
/// table's instant. A case count or table hash other than these fails, so a changed table never passes
/// unread; the generator checks the same hash in CI.
@MainActor
final class PhonePlanRowsTableTests: XCTestCase {
    /// The cases this replay was checked against; a table with more or fewer fails.
    private let checkedCases = 37
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the phone against each changed case, then update this pin.
    static let tableSHA256 = "fe66cbc324235acfc9015b185906919fb44fb562b04f03f8ac1249dc586e55a9"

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

    /// The cholesterol rows as cholesterolRows (MyDataView+Sections.swift) draws them, by id.
    private func cholesterol(_ page: HealthPage) -> [String] { page.lipids.map(\.id) }

    /// The row non-HDL opens, as the page resolved it; nil without a non-HDL row.
    private func nonHdlOpens(_ page: HealthPage) -> String? {
        page.lipids.compactMap { (lipid: HealthPage.Lipid) -> String? in if case .nonHdl(_, let opens) = lipid { opens.id } else { nil } }.first
    }

    /// The tiles each row's page draws (MetricDetailView.swift, `tileKeys(for:)`), by row id, for pages with any.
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
            // Non-HDL opens total cholesterol's page, as the phone drew it before the move.
            XCTAssertEqual(nonHdlOpens(page), row.cholesterol.contains("nonHdl") ? "total_cholesterol" : nil, "\(row.name): the row non-HDL opens")
            XCTAssertEqual(page.egfr?.page.id, row.egfrOpens, "\(row.name): the page the eGFR row opens")
            XCTAssertEqual(page.labs.map(\.id), row.labs, "\(row.name): the lab tests listed")
            XCTAssertEqual(tilePages(page, shown.myData), row.tilePages, "\(row.name): the tiles on each page")
        }
    }
}
