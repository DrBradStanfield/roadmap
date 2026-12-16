import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-12 AC20. Replay the records from ios/engine/limit-values-cases.test.ts through the bundled engine.
@MainActor
final class LimitValuesTableTests: XCTestCase {
    static let tableSHA256 = "dac02c62a190273ff8fcc7ee134371a91d86027fcbffdaa4cff793cdb2ece838"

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
        let units: String
        let changed: Bool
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
        XCTAssertEqual(table.corrections.count, 6)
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
                                     shownLpaUnit: "nmol/L", nowIso: table.now, deviceId: "phone", unitsJson: item.units)
            }
            let outcome = try HealthEngine.readPhoneEdit(XCTUnwrap(answer))
            let next = try XCTUnwrap(outcome.record)
            XCTAssertEqual(next != item.record, item.changed)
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
