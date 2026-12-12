import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by upload-usage-answers.test.ts.
final class UploadUsageAnswersTests: XCTestCase {
    static let tableSHA256 = "babbbd80fe9bc250aa7461fea7fb2ff1f8d1d9bd51eb7efe87b559a9aee51d11"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("upload-usage-answers", sha256: Self.tableSHA256, read: HealthEngine.readUploadUsageJson)
        XCTAssertEqual(rows.keys.sorted(), ["choosing", "open"])
        let choosing = try XCTUnwrap(rows["choosing"])
        XCTAssertNil(choosing.known)
        XCTAssertNil(choosing.failedFinal)
        XCTAssertNil(choosing.firstReadSeconds)
        XCTAssertEqual(rows["open"]?.known, 0)
        XCTAssertEqual(rows["open"]?.failedFinal, 1)
        XCTAssertEqual(rows["open"]?.firstReadSeconds, 4)
        XCTAssertEqual(try HealthEngine.readUploadUsageJson(#"{"known":null,"later":true}"#), choosing)
    }
}
