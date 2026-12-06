import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC37 (I-10): one failure shape for engine doors, declared ahead of use. The generated
/// `EngineFailure` decoder reads every case of the table made by running the engine's producers
/// (packages/health-core/src/__fixtures__/engine-failure-cases.json, from
/// ios/engine/engine-failure-cases.test.ts, copied here by ios/scripts/build-engine.mjs), and the
/// generated reason enums hold exactly the table's reason lists. A build reads a reason added later
/// as its kind and words (the table's `decoderOnly` cases), so an engine may add one. A table hash other than this
/// one fails, so a changed table never passes unread; the engine test checks the same hash in CI.
final class EngineFailureTableTests: XCTestCase {
    /// SHA-256 of the table file's bytes this decoder was checked against.
    static let tableSHA256 = "3b8b260f29e4f4be87c6e166278c6f426cb4391421fda5a1511eeb0ff61c826f"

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
        // Every listed reason decodes under its kind as its own case (allCases is a literal list of
        // distinct cases, its raw values the table's), with its message.
        for (known, reason) in zip(RefusalReason.allCases, reasons.refused) {
            XCTAssertEqual(try decode(#"{"kind":"refused","ok":false,"reason":"\#(reason)","message":"m \#(reason)"}"#), .refused(reason: known, message: "m \(reason)"), reason)
        }
        for (known, reason) in zip(CloudReason.allCases, reasons.cloud) {
            XCTAssertEqual(try decode(#"{"kind":"cloud","ok":false,"reason":"\#(reason)","message":"m \#(reason)"}"#), .cloud(reason: known, message: "m \(reason)"), reason)
        }
        for (known, reason) in zip(FailedReason.allCases, reasons.failed) {
            XCTAssertEqual(try decode(#"{"kind":"failed","ok":false,"reason":"\#(reason)","message":"m \#(reason)"}"#), .failed(reason: known, message: "m \(reason)"), reason)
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

    /// US-25 AC49: each failure, as the app reads it from a door, shows a refusal's words as they
    /// are, with the row holding the day, and keeps any other's for code; a record that is not one
    /// says it could not be opened.
    @MainActor
    func testEachFailureReadsAsTheAppsError_US25_AC49() throws {
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: table()) as? [String: Any])
        for row in try XCTUnwrap(object["cases"] as? [[String: Any]]) {
            let producer = try XCTUnwrap(row["producer"] as? String)
            let failure = try JSONDecoder().decode(EngineFailure.self, from: JSONSerialization.data(withJSONObject: row))
            let error = HealthEngine.EngineError(failure)
            switch failure {
            case .refused(_, let message, let existingId):
                XCTAssertEqual(error.localizedDescription, message, producer)
                XCTAssertEqual(RecordStore.ApplyResult(refusal: error), .refused(message: message, existingId: existingId), producer)
                XCTAssertTrue(RecordProblem.refuses(error), producer)
            case .failed(.invalidRecord, _):
                XCTAssertEqual(error.localizedDescription, "Something went wrong inside the app.", producer)
                XCTAssertTrue(RecordProblem.refuses(error), producer)
            case .cloud, .failed:
                XCTAssertEqual(error.localizedDescription, "Something went wrong inside the app.", producer)
                XCTAssertFalse(RecordProblem.refuses(error), producer)
            }
        }
    }

    /// A reason a later engine may add (decoder only, no producer): read as its kind and words,
    /// the reason kept as sent, and written back unchanged.
    func testAReasonAddedLaterReadsAsItsKindAndWords_US25_AC37() throws {
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: table()) as? [String: Any])
        let rows = try XCTUnwrap(object["decoderOnly"] as? [[String: Any]])
        XCTAssertEqual(rows.compactMap { $0["kind"] as? String }, ["refused", "cloud", "failed"])
        for row in rows {
            let failure = try JSONDecoder().decode(EngineFailure.self, from: JSONSerialization.data(withJSONObject: row))
            let reason = try XCTUnwrap(row["reason"] as? String)
            let message = try XCTUnwrap(row["message"] as? String)
            switch failure {
            case .refused(let read, let words, _): XCTAssertEqual(read, .unknown(reason)); XCTAssertEqual(words, message)
            case .cloud(let read, let words): XCTAssertEqual(read, .unknown(reason)); XCTAssertEqual(words, message)
            case .failed(let read, let words): XCTAssertEqual(read, .unknown(reason)); XCTAssertEqual(words, message)
            }
            let written = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(failure)) as? [String: Any])
            XCTAssertEqual(written as NSDictionary, row as NSDictionary)
        }
    }

    func testTheDecoderRefusesWhatIsNotAFailure_US25_AC37() throws {
        XCTAssertEqual(try decode(#"{"kind":"refused","ok":false,"reason":"slot-occupied","message":"m","existingId":"row-1"}"#),
                       .refused(reason: .slotOccupied, message: "m", existingId: "row-1"))
        for (kind, reason) in [("refused", "slot-occupied"), ("cloud", "unreachable"), ("failed", "engine-error")] {
            XCTAssertThrowsError(try decode(#"{"kind":"\#(kind)","ok":true,"reason":"\#(reason)","message":"m"}"#), "\(kind): ok must be false")
            XCTAssertThrowsError(try decode(#"{"kind":"\#(kind)","reason":"\#(reason)","message":"m"}"#), "\(kind): ok is required")
        }
        XCTAssertThrowsError(try decode(#"{"kind":"refused","ok":false,"reason":"slot-occupied"}"#), "message is required")
        XCTAssertThrowsError(try decode(#"{"kind":"refused","ok":false,"message":"m"}"#), "reason is required")
        // A reason off its kind's list is unknown, never a throw: a later engine may add one.
        XCTAssertEqual(try decode(#"{"kind":"cloud","ok":false,"reason":"slot-occupied","message":"m"}"#), .cloud(reason: .unknown("slot-occupied"), message: "m"))
        XCTAssertThrowsError(try decode(#"{"kind":"other","ok":false,"reason":"engine-error","message":"m"}"#), "an unknown kind")
    }
}
