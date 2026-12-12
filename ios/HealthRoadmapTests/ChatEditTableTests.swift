import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-67 AC7. Replay chat-edit-cases.test.ts through the bundled engine and the app's preview reader.
final class ChatEditTableTests: XCTestCase {
    static let tableSHA256 = "b7b014254d08f849b1e75392858e0938416c6e953e578e209ab6aa5dd4e7bb28"

    private struct Table: Decodable {
        struct Row: Decodable {
            struct Lines: Decodable {
                let medications: [ChatEditsPreview.Line]
                let review: [ChatEditsPreview.Line]
            }
            struct Refused: Decodable {
                let medications: String?
                let review: String?
            }
            let name: String
            let profile: OpaqueJSON
            let edits: OpaqueJSON
            let refused: Refused
            let phone: Lines
        }
        let cases: [Row]
    }

    func testChatEditBanners_US67_AC7() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chat-edit-cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let cases = try JSONDecoder().decode(Table.self, from: data).cases
        XCTAssertEqual(cases.count, 9)
        let engine = try HealthEngine()
        let now = Date(timeIntervalSince1970: 1_793_606_400)
        let empty = try engine.blocking { try $0.newRecord(now: now, deviceId: "test") }
        var file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(empty.utf8)) as? [String: Any])
        for row in cases {
            file["profile"] = try JSONSerialization.jsonObject(with: Data(row.profile.text.utf8))
            let record = String(decoding: try JSONSerialization.data(withJSONObject: file), as: UTF8.self)
            let preview = try engine.blocking { [edits = row.edits] in
                try $0.chatEdits(recordJSON: record, edits: edits, now: now, deviceId: "test", today: "2026-11-02", units: "{}")
            }
            XCTAssertEqual(preview.medications != nil, !row.phone.medications.isEmpty || row.refused.medications != nil, row.name)
            XCTAssertEqual(preview.review != nil, !row.phone.review.isEmpty || row.refused.review != nil, row.name)
            XCTAssertEqual(preview.medications?.lines ?? [], row.phone.medications, row.name)
            XCTAssertEqual(preview.review?.lines ?? [], row.phone.review, row.name)
            XCTAssertEqual(preview.medications?.refusal, row.refused.medications, row.name)
            XCTAssertEqual(preview.review?.refusal, row.refused.review, row.name)
            XCTAssertEqual(preview.medications?.undo != nil, !row.phone.medications.isEmpty, row.name)
        }
    }
}
