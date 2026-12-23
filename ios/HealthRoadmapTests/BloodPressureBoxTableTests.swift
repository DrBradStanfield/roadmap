import CryptoKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class BloodPressureBoxTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCount = 43
    /// Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "73ecb02100330c3ba50094222ab7cdfe8d47a181f374444e4b1e15057bc2e1ac"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "pressure-box-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func range(_ value: Any?) throws -> MyData.InputRange? {
        guard let range = value as? Row else { return nil }
        return MyData.InputRange(min: try XCTUnwrap(range["min"] as? Double), max: try XCTUnwrap(range["max"] as? Double))
    }

    func testEveryRowOfTheTable_US03_AC14() throws {
        let cases = try XCTUnwrap(try table()["cases"] as? [Row])
        XCTAssertEqual(cases.count, checkedCount, "the table changed: check the Swift against it, then update checkedCount")
        for entry in cases {
            let name = entry["name"] as? String ?? "?"
            XCTAssertFalse(entry.keys.contains("phone"), "one rule: no row holds a phone answer of its own")
            let text = try XCTUnwrap(entry["text"] as? String), top = try XCTUnwrap(entry["top"] as? Bool)
            let other = entry["other"] as? Double
            let expected = try XCTUnwrap(entry["stillSaves"] as? Bool)
            XCTAssertEqual(BloodPressureSheet.stillSaves(text, range: try range(entry["range"]), other: other, top: top), expected, name)
        }
    }
}
