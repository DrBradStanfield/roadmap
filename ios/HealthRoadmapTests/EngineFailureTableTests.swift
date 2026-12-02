import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC37 (I-10): one failure shape for engine doors, declared ahead of use. The generated
/// `EngineFailure` decoder reads every case of the table made by running the engine's producers
/// (packages/health-core/src/__fixtures__/engine-failure-cases.json, from
/// ios/engine/engine-failure-cases.test.ts, copied here by ios/scripts/build-engine.mjs), and the
/// generated reason enums hold exactly the table's reason lists. A table hash other than this
/// one fails, so a changed table never passes unread; the engine test checks the same hash in CI.
final class EngineFailureTableTests: XCTestCase {
    /// SHA-256 of the table file's bytes this decoder was checked against.
    static let tableSHA256 = "7fe0a70a49b94d7d1686fed69569fbbf5623c7b076e14d89100b44ca3273870c"

    private struct Table: Decodable {
        struct Reasons: Decodable {
            let refused: [String]
            let cloud: [String]
            let failed: [String]
        }
        let reasons: Reasons
    }

    private func table() throws -> Data {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "engine-failure-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check each changed case, then update tableSHA256")
        return data
    }

    private func decode(_ json: String) throws -> EngineFailure {
        try JSONDecoder().decode(EngineFailure.self, from: Data(json.utf8))
    }

    func testTheReasonEnumsAreTheTablesLists_US25_AC37() throws {
        let reasons = try JSONDecoder().decode(Table.self, from: table()).reasons
        XCTAssertEqual(RefusalReason.allCases.map(\.rawValue), reasons.refused)
        XCTAssertEqual(CloudReason.allCases.map(\.rawValue), reasons.cloud)
        XCTAssertEqual(FailedReason.allCases.map(\.rawValue), reasons.failed)
        // Every listed reason decodes under its kind.
        for (kind, list) in [("refused", reasons.refused), ("cloud", reasons.cloud), ("failed", reasons.failed)] {
            for reason in list {
                XCTAssertNoThrow(try decode(#"{"kind":"\#(kind)","ok":false,"reason":"\#(reason)","message":"m"}"#), "\(kind) \(reason)")
            }
        }
    }

    /// Each case decodes, and writes back as the engine wrote it, its producer aside.
    func testEveryProducersFailureDecodes_US25_AC37() throws {
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: table()) as? [String: Any])
        let rows = try XCTUnwrap(object["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(rows.count, 30)
        for row in rows {
            let producer = try XCTUnwrap(row["producer"] as? String)
            let failure = try JSONDecoder().decode(EngineFailure.self, from: JSONSerialization.data(withJSONObject: row))
            let written = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(failure)) as? [String: Any])
            XCTAssertEqual(written as NSDictionary, row.filter { $0.key != "producer" } as NSDictionary, producer)
        }
    }

    func testTheDecoderRefusesWhatIsNotAFailure_US25_AC37() throws {
        XCTAssertEqual(try decode(#"{"kind":"refused","ok":false,"reason":"slot-occupied","message":"m","existingId":"row-1"}"#),
                       .refused(reason: .slotOccupied, message: "m", existingId: "row-1"))
        XCTAssertThrowsError(try decode(#"{"kind":"refused","ok":true,"reason":"slot-occupied","message":"m"}"#), "ok must be false")
        XCTAssertThrowsError(try decode(#"{"kind":"refused","reason":"slot-occupied","message":"m"}"#), "ok is required")
        XCTAssertThrowsError(try decode(#"{"kind":"refused","ok":false,"reason":"made-up","message":"m"}"#), "a reason off the list")
        XCTAssertThrowsError(try decode(#"{"kind":"cloud","ok":false,"reason":"slot-occupied","message":"m"}"#), "a refusal's reason under cloud")
        XCTAssertThrowsError(try decode(#"{"kind":"other","ok":false,"reason":"engine-error","message":"m"}"#), "an unknown kind")
    }
}
