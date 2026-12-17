import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-67 AC8. Replay chat-undo-cases.json (packages/health-core/src/__fixtures__, made by
/// chat-undo-cases.test.ts and copied here by ios/scripts/build-engine.mjs) through the bundled
/// engine: the record holds each case's `current` rows, and the reply's Undo either puts its
/// `before` rows back or is refused with the app's "record changed" sentence, writing nothing.
@MainActor
final class ChatUndoTableTests: XCTestCase {
    static let tableSHA256 = "320b8fff1b6184961f7f18301b823fb2b8540c5dc7a11caab5f70c5018e7b624"

    private struct Table: Decodable {
        struct Row: Decodable {
            let name: String
            let before: [ChatMedicationRow]
            let written: [ChatMedicationRow]?
            let current: [ChatMedicationRow]
            let outcome: String
        }
        let cases: [Row]
    }

    func testChatUndoRestoresOnlyWhatTheChatWrote_US67_AC8() async throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chat-undo-cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let cases = try JSONDecoder().decode(Table.self, from: data).cases
        XCTAssertEqual(cases.count, 12)
        let engine = try HealthEngine()
        let now = Date(timeIntervalSince1970: 1_793_606_400)
        let stamp = now.formatted(.iso8601)
        let empty = try await engine.newRecord(now: now, deviceId: "test")
        var file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(empty.utf8)) as? [String: Any])
        for row in cases {
            file["medications"] = row.current.enumerated().map { index, m -> [String: Any] in
                ["id": "m\(index)", "medicationKey": m.medicationKey, "drugName": m.drugName,
                 "doseValue": m.doseValue ?? NSNull(), "doseUnit": m.doseUnit ?? NSNull(), "updatedAt": stamp, "lamport": 0]
            }
            let record = String(decoding: try JSONSerialization.data(withJSONObject: file), as: UTF8.self)
            let undo = try JSONDecoder().decode(OpaqueJSON.self, from: JSONEncoder().encode(EngineEdit.chatUndo(medications: row.before, written: row.written)))
            do {
                let outcome = try await engine.apply(.engineEdit(undo), to: record, now: now, deviceId: "test")
                XCTAssertEqual(row.outcome, "restore", row.name)
                let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try XCTUnwrap(outcome.record).utf8)) as? [String: Any])
                let held = try JSONDecoder().decode([ChatMedicationRow].self, from: JSONSerialization.data(withJSONObject: saved["medications"] ?? []))
                for m in row.before {
                    XCTAssertEqual(held.first { $0.medicationKey == m.medicationKey }, m, row.name)
                }
            } catch HealthEngine.EngineError.refused(let message, let reason, _) {
                XCTAssertEqual(row.outcome, "refuse", row.name)
                XCTAssertEqual(message, ChatEdits.moved, row.name)
                XCTAssertEqual(reason, .recordChanged, row.name)
            }
        }
    }
}
