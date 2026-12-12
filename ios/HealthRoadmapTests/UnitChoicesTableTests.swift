import XCTest
@testable import HealthRoadmap

@MainActor
final class UnitChoicesTableTests: XCTestCase {
    static let tableSHA256 = "20c9f4c30240acac8597e5cae3c393442f5cf1649ecb65e9fc6df3d3e4859406"

    func testEveryRow_US25_AC63() throws {
        typealias Row = [String: Any]
        let data = try RuleTable.data(in: Bundle(for: Self.self), named: "unit-choices-cases", sha256: Self.tableSHA256)
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
        let rows = try XCTUnwrap(table["cases"] as? [Row])
        XCTAssertEqual(rows.count, 11)
        XCTAssertEqual(UnitChoices.switchable, Set(try XCTUnwrap(table["switchable"] as? [String])))
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        for row in rows {
            let name = try XCTUnwrap(row["name"] as? String)
            let saved = try XCTUnwrap(row["saved"])
            if saved is NSNull {
                defaults.removeObject(forKey: "unitChoices.v1")
            } else {
                defaults.set(saved, forKey: "unitChoices.v1")
            }
            let metric = try XCTUnwrap(row["metric"] as? String)
            let record = try XCTUnwrap(row["record"] as? String)
            let answer = try XCTUnwrap(row["expected"] as? String)
            XCTAssertEqual(UnitChoices.saved(defaults).system(for: metric, record: record), answer, name)
        }
    }
}
