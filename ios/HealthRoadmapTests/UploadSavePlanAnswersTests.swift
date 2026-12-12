import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by upload-save-plan-answers.test.ts.
final class UploadSavePlanAnswersTests: XCTestCase {
    static let tableSHA256 = "92f7633be9c8cb7fcc256b3682846ba46865ed5b62c8b51de1bafd603ccec75e"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("upload-save-plan-answers", sha256: Self.tableSHA256, read: HealthEngine.readUploadSavePlanJson)
        XCTAssertEqual(rows.keys.sorted(), ["empty", "open"])
        XCTAssertEqual(rows["empty"]?.documents, [])
        let letter = try XCTUnwrap(rows["open"]?.documents.first)
        XCTAssertEqual(letter.fileId, "letter")
        XCTAssertEqual(letter.fields.contentMd, "# Letter")
    }

    func testMissingLetterTextDoesNotRead() {
        let text = #"{"documents":[{"fileId":"letter","fields":{}}]}"#
        XCTAssertThrowsError(try HealthEngine.readUploadSavePlanJson(text))
    }
}
