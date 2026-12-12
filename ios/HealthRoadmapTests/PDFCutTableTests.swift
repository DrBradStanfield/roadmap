import XCTest
@testable import HealthRoadmap

@MainActor
final class PDFCutTableTests: XCTestCase {
    static let tableSHA256 = "66373140697323b488342b282b68d8e6a9dffff6b0d28f1d56ebc7bee8b6e15f"

    private struct Answer: Decodable {
        let kept: String
        let truncated: Bool
    }

    private struct Row: Decodable {
        let name: String
        let text: String
        let limit: Int
        let expected: Answer
    }

    func testEveryRow_US12_AC38() throws {
        let rows = try RuleTable.rows(Row.self, in: Bundle(for: Self.self), named: "pdf-cut-cases",
                                      count: 12, sha256: Self.tableSHA256)
        for row in rows {
            let answer = row.expected
            let (kept, truncated) = LabFileReader.cutText(row.text, limit: row.limit)
            XCTAssertEqual(Array(kept.utf16), Array(answer.kept.utf16), row.name)
            XCTAssertEqual(truncated, answer.truncated, row.name)
        }
    }
}
