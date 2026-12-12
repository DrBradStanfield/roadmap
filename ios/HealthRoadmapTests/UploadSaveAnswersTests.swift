import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by upload-save-answers.test.ts.
final class UploadSaveAnswersTests: XCTestCase {
    static let tableSHA256 = "1cf328d1780c7e6b8c308fbf11d4203ee16bd0e801d3d560525348e3bd848497"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("upload-save-answers", sha256: Self.tableSHA256, read: HealthEngine.readUploadSaveJson)
        XCTAssertEqual(rows.keys.sorted(), ["cloud", "local", "refused"])
        let local = try XCTUnwrap(rows["local"])
        XCTAssertTrue(local.ok)
        XCTAssertNotNil(local.record)
        XCTAssertNil(local.erase)
        let outcome = try XCTUnwrap(local.outcome)
        XCTAssertEqual(outcome.values, 0)
        XCTAssertEqual(outcome.documents, 0)
        XCTAssertEqual(outcome.archived, 0)
        XCTAssertEqual(outcome.unstored, 0)
        XCTAssertEqual(outcome.skippedValues, 1)
        XCTAssertEqual(outcome.skippedLabValues, 1)
        XCTAssertEqual(outcome.refused?.first?["reason"], "misread")
        XCTAssertNotNil(rows["cloud"]?.erase)
        XCTAssertNil(rows["cloud"]?.outcome?.refused)
        XCTAssertEqual(rows["refused"]?.ok, false)
        XCTAssertNotNil(rows["refused"]?.message)
        XCTAssertNil(rows["refused"]?.record)
    }

    func testOlderOutcomeAndLaterFields() throws {
        let text = #"{"ok":true,"outcome":{"values":1,"documents":0,"archived":0,"later":true},"order":99}"#
        let outcome = try XCTUnwrap(HealthEngine.readUploadSaveJson(text).outcome)
        XCTAssertEqual(outcome.values, 1)
        XCTAssertNil(outcome.unstored)
        XCTAssertNil(outcome.skippedValues)
        XCTAssertNil(outcome.skippedLabValues)
        XCTAssertThrowsError(try HealthEngine.readUploadSaveJson(#"{"ok":true,"outcome":{}}"#))
    }
}
