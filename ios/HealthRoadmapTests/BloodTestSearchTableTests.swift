import XCTest
@testable import HealthRoadmap

/// What Add blood test lists and offers, as health-core sends it to Android.
@MainActor
final class BloodTestSearchTableTests: XCTestCase {
    // Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "07306ec16449175427b8454c8532c4b9a01b6b26bda7a131b7f3f28c016ce0d5"

    private struct Held: Decodable { let id: String, key: String, core: Bool, label: String, unit: String }
    private struct Found: Decodable, Equatable { let row: String?, name: String, units: [String] }
    private struct Case: Decodable { let name: String, typed: String, offersPsa: Bool, found: [LabSearchMatch], tests: [Found], add: String? }
    private struct Table: Decodable { let rows: [Held], cases: [Case] }

    func testTheSheetListsWhatHealthCoreSays_US83_AC5_US73_AC8() throws {
        let table = try JSONDecoder().decode(Table.self, from: RuleTable.data(in: Bundle(for: Self.self), named: "blood-test-search-cases", sha256: Self.tableSHA256))
        XCTAssertFalse(table.cases.isEmpty)
        for one in table.cases {
            let data = try data(table.rows, offersPsa: one.offersPsa)
            let typed = one.typed.trimmingCharacters(in: .whitespaces)
            let items = AddBloodTestSheet.items(typed: typed, held: AddBloodTestSheet.held(data), found: one.found)
            XCTAssertEqual(items.map { item in
                switch item.pick {
                case .row(let row): Found(row: row.id, name: item.name, units: [item.unit])
                case .named(let name, let units): Found(row: nil, name: name, units: units)
                }
            }, one.tests, one.name)
            XCTAssertEqual(items.isEmpty && !typed.isEmpty ? typed : nil, one.add, one.name)
        }
    }

    /// A drawn record that holds the table's rows and no others.
    private func data(_ rows: [Held], offersPsa: Bool) throws -> MyData {
        let lines = rows.map { row -> [String: Any] in
            ["metric": row.key, "label": row.label, "unit": row.unit, "series": row.core ? NSNull() : "lab"]
        }
        let core = zip(rows, lines).filter { $0.0.core }
        var view = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(Self.empty.utf8)) as? [String: Any])
        view["bloodTests"] = core.filter { $0.0.key != "psa" }.map(\.1)
        view["psa"] = core.first { $0.0.key == "psa" }?.1
        view["labTests"] = zip(rows, lines).filter { !$0.0.core }.map(\.1)
        view["planRows"] = ["offersPsa": offersPsa, "cholesterol": [String](), "tilePages": [String: [String]]()]
        return try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: view))
    }

    private static let empty = """
    {"unitSystem": "si", "profile": {"heightUnit": "cm"}, "vitals": [], "medications": [], "screenings": [],
     "supplements": {"active": [], "stopped": [], "choices": [], "units": []}, "months": {"past": [], "future": []}}
    """
}
