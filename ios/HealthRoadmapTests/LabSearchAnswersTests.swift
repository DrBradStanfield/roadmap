import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Captured by lab-search-answers.test.ts.
final class LabSearchAnswersTests: XCTestCase {
    static let tableSHA256 = "2fdd905de0f0aef85b1ac7023560fd43311f8b7e5956ed7572e9f2291a227884"

    func testCapturedAnswers() throws {
        let rows = try optionalAnswers("lab-search-answers", sha256: Self.tableSHA256, read: HealthEngine.readLabSearchJson)
        XCTAssertEqual(rows.keys.sorted(), ["blank", "catalogue", "core"])
        XCTAssertEqual(rows["blank"], [])
        let first = try XCTUnwrap(rows["core"]?.first)
        XCTAssertEqual(first.key, "creatinine")
        XCTAssertEqual(first.kind, "core")
        XCTAssertFalse(first.units.isEmpty)
        XCTAssertEqual(rows["catalogue"]?.first?.name, "Ferritin")
        XCTAssertEqual(rows["catalogue"]?.first?.kind, "catalogue")
    }

    func testLaterKindsAndFieldsRead() throws {
        let text = #"[{"name":"x","key":"k","kind":"later","units":[],"extra":true}]"#
        XCTAssertEqual(try HealthEngine.readLabSearchJson(text).first?.kind, "later")
        XCTAssertThrowsError(try HealthEngine.readLabSearchJson("[{}]"))
    }
}
