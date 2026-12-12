import XCTest
@testable import HealthRoadmap

@MainActor
final class PDFClassificationTableTests: XCTestCase {
    static let tableSHA256 = "781975fd628117a051b0a51296175044495770a1e8e83d2ba04542ab6c0c0676"

    private struct Row: Decodable {
        let name: String
        let text: String
        let threshold: Int
        let expected: String
        let phone: String?
    }

    func testEveryRow_US52_AC25() throws {
        let rows = try RuleTable.rows(Row.self, in: Bundle(for: Self.self), named: "pdf-classification-cases",
                                      count: 7, sha256: Self.tableSHA256)
        for row in rows {
            XCTAssertEqual(row.threshold, LabFileReader.Limits.today.textPageThreshold, row.name)
            let text = LabFileReader.isTextPage(row.text, threshold: row.threshold)
            XCTAssertEqual(text ? "text" : "image", row.phone ?? row.expected, row.name)
        }
    }
}
