import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-12 AC20. Replay the records from ios/engine/limit-values-cases.test.ts through the bundled engine.
@MainActor
final class LimitValuesTableTests: XCTestCase {
    static let tableSHA256 = "42514ed38654fb1a76c02652afad8b4f0a70ae80a0190cae698bebb670da139e"

    private struct Table: Decodable {
        let now: String
        let date: String
        let plans: [PlanCase]
        let corrections: [Correction]
        let previews: [Preview]
    }

    private struct PlanCase: Decodable {
        let record: String
        let tile: String?
    }

    private struct Correction: Decodable {
        let record: String
        let edit: String
        let id: String
        let value: Double
    }

    private struct Preview: Decodable {
        let record: String
        let edits: String
        let replaces: String
    }

    func testUS12AC20Limits() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "limit-values-cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let table = try JSONDecoder().decode(Table.self, from: data)
        XCTAssertEqual(table.plans.count, 5)
        XCTAssertEqual(table.corrections.count, 3)
        XCTAssertEqual(table.previews.count, 2)
        let engine = try HealthEngine()
        for item in table.plans {
            let screen = try engine.blocking {
                try $0.doorScreenJson(recordJson: item.record, nowIso: table.now, deviceId: "phone", unitsJson: "{}")
            }
            let tiles = try XCTUnwrap(screen.plan.tiles)
            XCTAssertEqual(tiles.first { $0.key == "nonHdl" }?.value, item.tile)
            let rows = try XCTUnwrap(screen.myData.planRows?.value)
            XCTAssertEqual(rows.cholesterol.contains("nonHdl"), item.tile != nil)
        }
        for item in table.corrections {
            let answer = try engine.blocking {
                try $0.doorPhoneEdit(recordJson: item.record, editJson: item.edit, shownEpoch: 0, shownUnits: "si",
                                     shownLpaUnit: "nmol/L", nowIso: table.now, deviceId: "phone", unitsJson: "{}")
            }
            let outcome = try HealthEngine.readPhoneEdit(XCTUnwrap(answer))
            let next = try XCTUnwrap(outcome.record)
            let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(next.utf8)) as? [String: Any])
            // The engine may hold a core blood test in either list: look in both, as the engine's own test does.
            let rows = ((file["labValues"] as? [[String: Any]]) ?? []) + ((file["measurements"] as? [[String: Any]]) ?? [])
            let original = try XCTUnwrap(rows.first { $0["id"] as? String == item.id })
            XCTAssertEqual(original["status"] as? String, "entered-in-error")
            if item.id == "hdl" {
                XCTAssertEqual(original["comparator"] as? String, ">")
            }
            let corrections = rows.filter { $0["correctsId"] as? String == item.id }
            XCTAssertEqual(corrections.count, 1)
            let saved = try XCTUnwrap(corrections.first)
            XCTAssertEqual(saved["status"] as? String, "active")
            XCTAssertEqual(saved["value"] as? Double, item.value)
            XCTAssertNil(saved["comparator"])
        }
        for item in table.previews {
            let preview = try engine.blocking {
                try $0.doorChatEditsJson(recordJson: item.record, editsJson: item.edits, nowIso: table.now,
                                         deviceId: "phone", today: table.date, unitsJson: "{}")
            }
            XCTAssertEqual(preview.review?.lines.first?.replaces, item.replaces)
        }
    }
}
