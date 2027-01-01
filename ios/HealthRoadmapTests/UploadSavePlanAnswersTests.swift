import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by upload-save-plan-answers.test.ts.
final class UploadSavePlanAnswersTests: XCTestCase {
    static let tableSHA256 = "cae41f2421614ca8141cd8cf1b73a2973a891b5dbde86e9962362995ed837207"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("upload-save-plan-answers", sha256: Self.tableSHA256, read: HealthEngine.readUploadSavePlanJson)
        XCTAssertEqual(rows.keys.sorted(), ["empty", "open"])
        XCTAssertEqual(rows["empty"]?.documents, [])
        let letter = try XCTUnwrap(rows["open"]?.documents.first)
        XCTAssertEqual(letter.fileId, "letter")
        XCTAssertEqual(letter.fields.contentMd, "# Letter\n## Notes\nText\n- Item\n1. Step\n| Column |\n| --- |\n| Cell |")
    }

    func testMissingLetterTextDoesNotRead() {
        let text = #"{"documents":[{"fileId":"letter","fields":{}}]}"#
        XCTAssertThrowsError(try HealthEngine.readUploadSavePlanJson(text))
    }
}
