import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by upload-verdicts-answers.test.ts.
final class UploadVerdictsAnswersTests: XCTestCase {
    static let tableSHA256 = "41c1a299a1b79ed049a9a02473ef1cb14fb1d23cccbe052ecc692b0f6c3de837"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("upload-verdicts-answers", sha256: Self.tableSHA256, read: HealthEngine.readUploadVerdictsJson)
        XCTAssertEqual(rows.keys.sorted(), ["empty", "pick"])
        XCTAssertEqual(rows["empty"]?.files, [])
        let pick = try XCTUnwrap(rows["pick"])
        XCTAssertEqual(pick.files, [.keep, .tooLarge, .unsupported])
        XCTAssertEqual(pick.zipMembers, [.hidden, .keep])
        XCTAssertEqual(pick.fileTypes?["pdf"], "application/pdf")
        XCTAssertNotNil(pick.limits.textPageThreshold)
        XCTAssertNotNil(pick.limits.pdfPages)
    }

    func testOlderLimitsAndLaterVerdicts() throws {
        let older = try HealthEngine.readUploadVerdictsJson(#"{"limits":{"fileBytes":1,"zipMembers":1,"folderBytes":1,"pdfPages":null},"files":["keep"],"zipMembers":[]}"#)
        XCTAssertNil(older.limits.pdfPages)
        XCTAssertNil(older.limits.textPageThreshold)
        XCTAssertNil(older.fileTypes)
        // A verdict this build does not list fails the read, so the reader keeps nothing.
        let text = #"{"limits":{"fileBytes":1,"zipMembers":1,"folderBytes":1,"pdfPages":null},"files":["later"],"zipMembers":[]}"#
        XCTAssertThrowsError(try HealthEngine.readUploadVerdictsJson(text))
        let rules = LabFileReader.Rules(answer: text, files: [.init(name: "test.pdf", bytes: 1)], members: [])
        XCTAssertEqual(rules.maxMembers, 0)
        XCTAssertEqual(rules.file("test.pdf", 1), .unsupported)
    }
}
