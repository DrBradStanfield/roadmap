import CryptoKit
import XCTest
@testable import HealthRoadmap

final class SupplementSheetTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCounts = ["doses": 23, "names": 29]
    static let tableSHA256 = "2e201b548bc9cbd86290b357ee98b897115a6bb74728e4da22d311e13b7042c2"

    private enum Unknown: Error { case name(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "supplement-sheet-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func save(_ value: Any?) throws -> SupplementDoseEngine.Sent {
        let save = try XCTUnwrap(value as? Row, "save")
        switch save["kind"] as? String {
        case "send": return .send(save["dose"] as? Double)
        case "refused": return .refused(Self.doseRefused)
        case let kind: throw Unknown.name("save \(kind ?? "nil")")
        }
    }

    static let doseRefused = "Enter a dose greater than 0 and no more than 99999, with up to two decimal places. This dose was not saved."


    private func choice(_ name: String) -> SupplementsView.Choice {
        SupplementsView.Choice(key: name, name: name, featured: false, dose: nil, unit: nil)
    }

    func testEveryRowOfTheTable_US06() throws {
        let table = try table()
        for (section, count) in checkedCounts {
            XCTAssertEqual((table[section] as? [Any])?.count, count, "the table's \(section) changed: check the Swift against it, then update checkedCounts")
        }

        // In either section, `phone` gives the expected result where clients differ.
        for entry in try XCTUnwrap(table["doses"] as? [Row]) {
            let name = entry["name"] as? String ?? "?"
            let expected = try save(entry.keys.contains("phone") ? entry["phone"] : entry["save"])
            let sent = try SupplementDoseEngine.sent(try XCTUnwrap(entry["text"] as? String), stored: entry["stored"] as? Double, shown: entry["shown"] as? String)
            XCTAssertEqual(sent, expected, name)
        }

        for entry in try XCTUnwrap(table["names"] as? [Row]) {
            let name = entry["name"] as? String ?? "?"
            let expected = try XCTUnwrap((entry["phone"] as? Row) ?? entry, "expected")
            let choices = try XCTUnwrap(entry["choices"] as? [String]).map(choice)
            let taken = try XCTUnwrap(entry["taken"] as? [String])
            let search = try XCTUnwrap(entry["search"] as? String)
            let answer = try XCTUnwrap(try SupplementDoseEngine.engine.blocking { try $0.supplementSearch(search: search, choices: choices, taken: taken) })
            XCTAssertEqual(answer.state, try XCTUnwrap(expected["state"] as? String), "state: \(name)")
            let rows = AddSupplementSheet.rows(answer, choices: choices).map { row in
                switch row {
                case .choice(let choice): choice.name
                case .custom(let typed): "+ " + typed
                }
            }
            XCTAssertEqual(rows, try XCTUnwrap(expected["options"] as? [String]), "options: \(name)")
            if case .custom(let typed)? = AddSupplementSheet.rows(answer, choices: choices).last {
                XCTAssertEqual(typed, try XCTUnwrap(expected["typed"] as? String), "typed: \(name)")
            }
        }
    }
}
