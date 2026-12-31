import CryptoKit
import XCTest
@testable import HealthRoadmap

final class EngineFailureTableTests: XCTestCase {
    static let tableSHA256 = "1eb1e119f38d9e8db5e41dfdc6951d76a03e5a6eb5386565ec77e4f7858d2234"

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

    // Only refusal messages are for display. Keep other failure messages for code.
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
            case .cloud(.differentRecord, let message, let onSwitch):
                XCTAssertNotNil(onSwitch, producer)
                XCTAssertEqual(error.localizedDescription, message, producer)
                XCTAssertFalse(RecordProblem.refuses(error), producer)
            case .cloud, .failed:
                XCTAssertEqual(error.localizedDescription, "Something went wrong inside the app.", producer)
                XCTAssertFalse(RecordProblem.refuses(error), producer)
            }
        }
    }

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
            case .cloud(let read, let words, _): XCTAssertEqual(read, .unknown(reason)); XCTAssertEqual(words, message)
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
        XCTAssertEqual(try decode(#"{"kind":"cloud","ok":false,"reason":"slot-occupied","message":"m"}"#), .cloud(reason: .unknown("slot-occupied"), message: "m"))
        XCTAssertThrowsError(try decode(#"{"kind":"other","ok":false,"reason":"engine-error","message":"m"}"#), "an unknown kind")
    }
}
