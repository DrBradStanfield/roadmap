import XCTest
@testable import HealthRoadmap

@MainActor
final class SupplementSearchTableTests: XCTestCase {
    static let tableSHA256 = "2a2c31505468be28df7099f3eb19c74057cdd6eadf3370c8d4efde902ead1316"

    private struct Row: Decodable {
        let name: String
        let choices: [String]
        let search: String
        let expected: [String]
        let phone: [String]?
    }

    func testEveryRow_US06_AC33() throws {
        let rows = try RuleTable.rows(Row.self, in: Bundle(for: Self.self), named: "supplement-search-cases",
                                      count: 9, sha256: Self.tableSHA256)
        for row in rows {
            let choices = row.choices.map { SupplementsView.Choice(key: $0, name: $0, featured: false, dose: nil, unit: nil) }
            // The sheet's rows as the engine answers them (US-06 AC36); the table holds the matches, the typed name aside.
            let answer = try SupplementDoseEngine.engine.blocking { try $0.supplementSearch(search: row.search, choices: choices, taken: []) }
            let matches = AddSupplementSheet.rows(answer, choices: choices).compactMap { if case .choice(let choice) = $0 { choice.name } else { nil } }
            XCTAssertEqual(matches, row.phone ?? row.expected, row.name)
        }
    }
}
