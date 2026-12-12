import XCTest
@testable import HealthRoadmap

@MainActor
final class TypedValueTableTests: XCTestCase {
    static let tableSHA256 = "9108e12bb77118d52b215e6bd06e1c297f7d67a6fbca72b869bcacf92563a5d3"

    private struct Answer: Decodable {
        let number: Double?
        let error: String?
    }

    private struct Row: Decodable {
        let name: String
        let text: String
        let range: MyData.InputRange
        let expected: Answer
        let phone: Answer?
    }

    func testEveryRow_US02_AC24() throws {
        let rows = try RuleTable.rows(Row.self, in: Bundle(for: Self.self), named: "typed-value-cases",
                                      count: 16, sha256: Self.tableSHA256)
        for row in rows {
            let answer = row.phone ?? row.expected
            let number = TypedNumber.read(row.text, range: row.range.bounds)
            XCTAssertEqual(number, answer.number, row.name)
            if let number {
                XCTAssertEqual(row.range.refusal(number), answer.error, row.name)
            }
            let message = ValueEntrySheet.footer(nil, text: row.text, range: row.range, editing: false)
            XCTAssertEqual(message, answer.error, row.name)
            // A save refusal takes precedence over both a comma question and a range message.
            let refusal = try XCTUnwrap(row.range.above)
            XCTAssertEqual(ValueEntrySheet.footer(refusal, text: row.text, range: row.range, editing: true), refusal, row.name)
        }
    }
}
