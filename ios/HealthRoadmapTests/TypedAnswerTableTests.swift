import CryptoKit
import XCTest
@testable import HealthRoadmap

final class TypedAnswerTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCount = 22
    static let tableSHA256 = "e8b5b0f706bf65345a61666ced0ea0d0fdb11119cfba8d6202dacebb5a7914c3"

    private let engine = try! HealthEngine()
    private func convert(_ value: Double, _ metric: String, _ from: String, _ to: String) async -> UnitConversion? {
        try? await engine.convert(value, metric: metric, from: from, to: to)
    }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "typed-profile-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    func testEveryRowOfTheTable_US54_AC6() async throws {
        let cases = try XCTUnwrap(try table()["cases"] as? [Row])
        XCTAssertEqual(cases.count, checkedCount, "the table changed: check the Swift against it, then update checkedCount")
        for entry in cases {
            let name = entry["name"] as? String ?? "?"
            let typed = try XCTUnwrap(entry["entry"] as? Row)
            var box = TypedAnswer(metric: try XCTUnwrap(typed["metric"] as? String), us: try XCTUnwrap(typed["us"] as? Bool))
            box.text = try XCTUnwrap(typed["text"] as? String)
            box.feet = try XCTUnwrap(typed["feet"] as? String)
            box.inches = try XCTUnwrap(typed["inches"] as? String)
            box.edited = true
            // `phone` marks a row where the clients differ.
            let expected = try XCTUnwrap((entry["phone"] ?? entry["answer"]) as? Row)
            let feetInches = (expected["feetInches"] as? Row).map { MyData.FeetInches(feet: $0["feet"] as? Int ?? -1, inches: $0["inches"] as? Int ?? -1) }
            XCTAssertEqual(box.feetInches, feetInches, "feetInches: \(name)")
            XCTAssertEqual(box.value, expected["value"] as? Double, "value: \(name)")
            let saved = await box.saved(recordUnits: try XCTUnwrap(entry["recordUnits"] as? String), convert: convert)
            XCTAssertEqual(saved, expected["saved"] as? Double, "saved: \(name)")
        }
    }
}
