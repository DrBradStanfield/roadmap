import CryptoKit
import XCTest
@testable import HealthRoadmap

/// Where each question of a screening stands, as health-core's screening-page.ts sends it to Android.
final class ScreeningPageTableTests: XCTestCase {
    // Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "0a68035284898936d97dc5875b25d3050818ba2f49d22c945c461246a4b80ddd"

    private struct Row: Decodable {
        let name: String
        let group: FormGroup
        let history: [ScreeningHistoryEntry]
        let page: ScreeningPage
    }

    private func pairs(_ options: [FormOption]) -> [String] { options.map { "\($0.value)=\($0.label)" } }

    private func test(_ sent: SheetTest) -> ScreeningTest {
        ScreeningTest(method: sent.method, date: sent.date, result: sent.result ?? "", id: sent.id)
    }

    func testEveryQuestionStandsWhereTheEnginePutsIt_US77_AC57() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "screening-page-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        for row in try JSONDecoder().decode([Row].self, from: data) {
            let record = ScreeningRecord(group: row.group), page = row.page, name = row.name
            let sheet = record.sheet(row.history)
            XCTAssertEqual(sheet.latest, page.latest.map(test), name)
            XCTAssertEqual(sheet.past.map(\.test), page.past.map(test), name)
            XCTAssertEqual(sheet.followup.map(\.key), page.followup, name)
            XCTAssertEqual(sheet.others.map(\.key), page.asked, name)
            let own = [record.methods.count > 1 ? record.methodField : nil, record.dateField, record.resultField].compactMap { $0?.key }
            XCTAssertEqual(sheet.latest != nil && record.dateField != nil ? own : [], page.shown, name)
            XCTAssertEqual(record.latestLine(row.history), page.latest?.line, name)
            XCTAssertEqual(sheet.past.map { record.line($0, dateFirst: true) }, page.past.map(\.line), name)
            XCTAssertEqual(record.recordsTests, page.adds, name)
            XCTAssertEqual(record.recordsTests || sheet.latest != nil || !sheet.past.isEmpty, page.tests != nil, name)
            XCTAssertEqual(pairs(record.methods), pairs(page.tests?.methods ?? []), name)
            XCTAssertEqual(record.recordsTests ? ScreeningRecord.question(record.methodField) : nil, page.methodQuestion, name)
            XCTAssertEqual(record.seen, page.seen, name)
            XCTAssertEqual(ScreeningInfo.link(record.id, about: page.guide)?.question, page.guide?.label, name)
        }
    }
}
