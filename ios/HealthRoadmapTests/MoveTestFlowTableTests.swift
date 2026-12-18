import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-04 AC8, AC11: the phone's move of a blood test (`MoveTestFlow`, a hand port) answers every case
/// of the table made from the web's reference, health-core move-test-flow.ts `transition`
/// (packages/health-core/src/__fixtures__/move-test-flow-cases.json, made by move-test-flow-cases.test.ts
/// and copied here by ios/scripts/build-engine.mjs). An unknown state, event or outcome name fails, and so
/// do a case count and a table hash other than the ones this port was checked against.
final class MoveTestFlowTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// Cases this port was checked against; a table with more or fewer fails.
    private let portedCases = 30
    /// SHA-256 of the table file's bytes this port was checked against. After a regenerated table,
    /// check the port against each changed case, then update this pin.
    static let tableSHA256 = "d2f8f64590d65f9a00bd4afd061b7263e72f1f0df62b75031d419f3f048f321f"

    private enum Unknown: Error { case name(String) }

    private func table() throws -> [Row] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "move-test-flow-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed case, then update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
        return try XCTUnwrap(table["cases"] as? [Row])
    }

    private func keep(_ value: Any?) throws -> MoveTestFlow.Keep {
        guard let name = value as? String, let keep = MoveTestFlow.Keep(rawValue: name) else { throw Unknown.name("keep \(value ?? "nil")") }
        return keep
    }

    private func answers(_ value: Any?) throws -> [String: MoveTestFlow.Keep] {
        try XCTUnwrap(value as? [String: Any], "answers").mapValues(keep)
    }

    private func failure(_ value: Any?) throws -> MoveTestFlow.Failure? {
        guard let row = value as? Row else { return nil }
        switch row["status"] as? String {
        case "error": return .error
        case "invalid":
            let refusal = try XCTUnwrap(row["refusal"] as? Row, "refusal")
            return .invalid(reason: try XCTUnwrap(refusal["reason"] as? String), message: try XCTUnwrap(refusal["message"] as? String))
        case let status: throw Unknown.name("failure \(status ?? "nil")")
        }
    }

    private func state(_ value: Any?) throws -> MoveTestFlow {
        let row = try XCTUnwrap(value as? Row, "a state")
        let opened = { try XCTUnwrap(row["opened"] as? Int, "opened") }
        let days = { (try XCTUnwrap(row["from"] as? String), try XCTUnwrap(row["to"] as? String)) }
        switch row["phase"] as? String {
        case "unasked": return .unasked
        case "closed": return .closed(opened: try opened())
        case "open":
            let (from, to) = try days()
            return .open(opened: try opened(), from: from, to: to, answers: try answers(row["answers"]), failure: try failure(row["failure"]))
        case "saving":
            let (from, to) = try days()
            return .saving(opened: try opened(), from: from, to: to, answers: try answers(row["answers"]))
        case let phase: throw Unknown.name("state \(phase ?? "nil")")
        }
    }

    private func event(_ value: Any?) throws -> MoveTestFlow.Event {
        let row = try XCTUnwrap(value as? Row, "an event")
        switch row["type"] as? String {
        case "pick": return .pick(from: try XCTUnwrap(row["from"] as? String), to: try XCTUnwrap(row["to"] as? String))
        case "answer": return .answer(heldId: try XCTUnwrap(row["heldId"] as? String), keep: try keep(row["keep"]))
        case "press": return .press
        case "close": return .close
        case "landed":
            let opened = try XCTUnwrap(row["opened"] as? Int, "opened")
            let outcome = try XCTUnwrap(row["outcome"] as? Row, "outcome")
            switch outcome["status"] as? String {
            case "ok": return .landed(opened: opened, .ok)
            // The table's outcome carries no words; no state keeps them.
            case "changed": return .landed(opened: opened, .changed(message: ""))
            default:
                guard let failure = try failure(outcome) else { throw Unknown.name("outcome") }
                return .landed(opened: opened, .failed(failure))
            }
        case let type: throw Unknown.name("event \(type ?? "nil")")
        }
    }

    func testEveryMoveTestTransition_US04AC8() throws {
        let cases = try table()
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the port against it, then update portedCases")
        for row in cases {
            let name = try XCTUnwrap(row["name"] as? String)
            let from = try state(row["state"]), on = try event(row["event"]), next = try state(row["next"])
            XCTAssertEqual(MoveTestFlow.transition(from, on), next, name)
        }
    }

    func testAnUnknownNameIsRefused_US04AC8() {
        XCTAssertThrowsError(try state(["phase": "moving"]))
        XCTAssertThrowsError(try event(["type": "drag"]))
        XCTAssertThrowsError(try event(["type": "landed", "opened": 1, "outcome": ["status": "later"]]))
        XCTAssertThrowsError(try keep("both"))
    }
}
