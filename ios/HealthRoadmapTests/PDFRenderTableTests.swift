import XCTest
@testable import HealthRoadmap

final class PDFRenderTableTests: XCTestCase {
    static let tableSHA256 = "58dbc8342e1c029c59c045fe5c73abe18a1c4e0c5b16df095d2df0dd4424f803"

    private struct Row: Decodable {
        let name: String
        let width, height: CGFloat
        let expected: [CGFloat]
    }

    func testThumbnailRequests_US52_AC26() throws {
        let rows = try RuleTable.rows(Row.self, in: Bundle(for: Self.self), named: "pdf-render-cases",
                                      count: 5, sha256: Self.tableSHA256)
        for row in rows {
            let size = LabFileReader.Limits.today.thumbnailSize(CGSize(width: row.width, height: row.height))
            XCTAssertEqual([size.width, size.height], row.expected, row.name)
        }
    }
}
