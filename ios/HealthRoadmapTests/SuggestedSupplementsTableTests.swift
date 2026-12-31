import XCTest
@testable import HealthRoadmap

/// What a tick and the "Which one?" box save, as health-core sends them to Android.
@MainActor
final class SuggestedSupplementsTableTests: XCTestCase {
    // Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "dd39bf8b33841d6ac6223754e0a180eed6b765670fbf735366a94efccbc7f142"

    private struct Saved: Decodable, Equatable {
        let key: String, name: String, dose: Double?, unit: String?
    }

    private struct Tick: Decodable {
        let name: String, row: SupplementListRow, stopped: [Saved], choices: [Saved], saves: Saved
    }

    private struct Name: Decodable { let typed: String, own: String, named: String }
    private struct Table: Decodable { let ticks: [Tick], names: [Name] }

    func testATickAndANameSaveWhatHealthCoreSays_US80_AC5() throws {
        let table = try JSONDecoder().decode(Table.self, from: RuleTable.data(in: Bundle(for: Self.self), named: "supplement-tick-cases", sha256: Self.tableSHA256))
        XCTAssertFalse(table.ticks.isEmpty || table.names.isEmpty)
        for one in table.ticks {
            let view = SupplementsView(active: [], stopped: one.stopped.map { SupplementEntry(key: $0.key, name: $0.name, dose: $0.dose, unit: $0.unit, startedDay: "2026-01-01", stoppedDay: "2026-02-01") },
                                       choices: one.choices.map { SupplementChoice(key: $0.key, name: $0.name, featured: false, dose: $0.dose, unit: $0.unit) }, units: ["g"])
            XCTAssertEqual(SuggestedSupplementsSection.edit(one.row, ticked: true, supplements: view),
                           .supplement(key: one.saves.key, name: one.saves.name, dose: one.saves.dose, unit: one.saves.unit, stopped: false), one.name)
        }
        for one in table.names {
            let row = SupplementListRow(key: "x", name: one.own, title: one.own, dose: true, ticked: true)
            let search = try SupplementDoseEngine.engine.blocking { try $0.supplementSearch(search: one.typed, choices: [], taken: []) }
            XCTAssertEqual(SuggestedSupplementsSection.typedName(search, row: row), one.named, one.typed)
        }
    }
}
