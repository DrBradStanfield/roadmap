import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-62 AC49: the phone's rows built from the plan (`HealthPage`: the eGFR row, waist-to-height,
/// non-HDL, weight's BMI target and the lipid order; `PlanTiles`: the tile grade and the tile-to-page
/// map) are a copy of health-core's `planRows`, kept until every app in use reads the engine's own.
/// This pins the copy: for every case in the table generated from planRows
/// (packages/health-core/src/__fixtures__/plan-rows-cases.json, made by
/// ios/engine/plan-rows-cases.test.ts and copied here by ios/scripts/build-engine.mjs),
/// the page is built from the engine's answers for the case's record at the table's instant, and each
/// row is compared as the tab draws it (MyDataView+Sections.swift). A case count or table hash other
/// than this one fails, so a changed table is never passed unread; plan-rows-cases.test.ts checks
/// the hash against the committed table, so CI fails when the table changes and this pin does not.
/// CI only compiles this test; it passed on a Mac on 2026-12-04, in UTC and Pacific/Auckland, against
/// the table pinned below.
@MainActor
final class PlanRowsPinTests: XCTestCase {
    private typealias Row = [String: Any]
    /// The records in the table this test last passed against; a table with more or fewer fails.
    private let portedCases = 37
    /// SHA-256 of the table file's bytes this test last passed against. After a regenerated table,
    /// run this test against it, then update this pin.
    static let tableSHA256 = "1ef6dfd627cf15e2596bf8ed19143614851122150b68e11606ac6e971f16c09f"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "plan-rows-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the copy against each changed case, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    /// One row as the tab draws it, in the fields planRows gives.
    private struct Drawn: Equatable {
        var label: String?
        var latest: String?
        var unit: String?
        var day: String?
        var target: String?
        var previous: String?
        var grade: String?
        var trend: [Double]
        /// The page a tap opens: "core:<metric>" or "lab:<series>".
        var opens: String
    }

    /// A planRows row from the table; nil for none.
    private func drawn(_ value: Any?) -> Drawn? {
        guard let row = value as? Row else { return nil }
        let subject = row["subject"] as? [String: String] ?? [:]
        let opens = subject["kind"] == "lab" ? "lab:\(subject["seriesKey"] ?? "")" : "\(subject["kind"] ?? ""):\(subject["metric"] ?? "")"
        return Drawn(label: row["label"] as? String, latest: row["latest"] as? String, unit: row["unit"] as? String, day: row["day"] as? String,
                     target: row["target"] as? String, previous: row["previous"] as? String, grade: row["status"] as? String,
                     trend: (row["trend"] as? [NSNumber] ?? []).map(\.doubleValue), opens: opens)
    }

    private func opens(_ row: MyData.Row) -> String {
        HealthPage.isLabEgfr(row) ? "lab:\(row.metric)" : "core:\(row.metric)"
    }

    func testTheRowsFromThePlanAreHealthCores_US62_AC49() throws {
        let table = try table()
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let now = try XCTUnwrap(formatter.date(from: table["now"] as? String ?? ""), "the table's instant")
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the copy against it, then update portedCases")
        XCTAssertEqual(PlanTiles.pages, try XCTUnwrap(table["tilePages"] as? [String: [String]]), "each tile's page")
        let lipidOrder = try XCTUnwrap(table["lipidOrder"] as? [String])
        let engine = try HealthEngine()
        for row in cases {
            let name = row["name"] as? String ?? "?"
            let record = try XCTUnwrap(row["record"] as? String, name)
            let shown = try engine.blocking { try $0.screen(recordJSON: record, now: now, deviceId: "plan-rows-pin") }
            let series = { (key: String) in try? engine.blocking { try $0.history(recordJSON: record, metric: key, now: now, deviceId: "plan-rows-pin", series: key) } }
            let page = HealthPage(data: shown.myData, plan: shown.plan, layout: shown.topics, whtr: series("whtr"), egfr: series("egfr"))

            for (key, grade) in try XCTUnwrap(row["grades"] as? [String: Any], name) {
                XCTAssertEqual(PlanTiles.grade(page.tiles[key])?.rawValue, grade as? String, "\(name): the \(key) tile's grade")
            }
            XCTAssertEqual(page.weightTarget, row["weightTarget"] as? String ?? page.weight?.target, "\(name): weight's target")
            XCTAssertEqual(page.lipids.map(\.metric), lipidOrder.filter { metric in shown.myData.bloodTests.contains { $0.metric == metric } }, "\(name): the lipid order")

            let egfr = page.egfr.map {
                Drawn(label: $0.label, latest: $0.value, unit: $0.unit, day: $0.day, target: $0.target, previous: $0.previous,
                      grade: $0.grade?.rawValue, trend: $0.trend, opens: opens($0.page))
            }
            XCTAssertEqual(egfr, drawn(row["egfr"]), "\(name): the eGFR row")

            // The ratio's row shows where the waist's would (weightRows).
            let whtr = page.whtr.flatMap { ratio in page.waist.map { waist in
                Drawn(label: ratio.history.label, latest: ratio.latest.value, unit: "", day: ratio.latest.day, target: ratio.history.target,
                      previous: ratio.previous, grade: PlanTiles.grade(page.tiles["whtr"])?.rawValue, trend: ratio.trend, opens: opens(waist))
            } }
            XCTAssertEqual(whtr, drawn(row["whtr"]), "\(name): the waist-to-height row")

            let nonHdl = page.nonHdl.map {
                Drawn(label: $0.tile.label, latest: $0.tile.value, unit: $0.tile.unit, day: $0.total.latest?.day, target: $0.tile.status?.label,
                      previous: nil, grade: PlanTiles.grade($0.tile)?.rawValue, trend: [], opens: opens($0.total))
            }
            XCTAssertEqual(nonHdl, drawn(row["nonHdl"]), "\(name): the non-HDL row")
        }
    }
}
