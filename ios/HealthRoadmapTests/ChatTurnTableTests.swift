import CryptoKit
import XCTest
@testable import HealthRoadmap

final class ChatTurnTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let portedCases = 44
    /// Check the port against each changed case before updating this pin.
    static let tableSHA256 = "4640a3a5767baf0db25fa2c467ce006677f052050e3d2b83bf767186d1660ea8"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chat-turn-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed case, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func state(_ row: Any?) throws -> ChatTurn {
        let row = try XCTUnwrap(row as? Row, "a state")
        let turn = try XCTUnwrap(row["turn"] as? Int, "turn")
        switch row["phase"] as? String {
        case "idle": return .idle(turn: turn)
        case "sending": return .sending(turn: turn)
        case "streaming": return .streaming(turn: turn)
        case "orphaned": return .orphaned(turn: turn)
        case let phase: throw Unknown.name("state \(phase ?? "nil")")
        }
    }

    private func event(_ row: Any?) throws -> ChatTurn.Event {
        let row = try XCTUnwrap(row as? Row, "an event")
        let turn = { try XCTUnwrap(row["turn"] as? Int, "turn") }
        switch row["type"] as? String {
        case "send": return .send
        case "delta": return .delta(turn: try turn())
        case "done": return .done(turn: try turn())
        case "failed": return .failed(turn: try turn())
        case "erase": return .erase
        case let type: throw Unknown.name("event \(type ?? "nil")")
        }
    }

    private enum Unknown: Error { case name(String) }

    func testEveryCaseOfTheWebTable_US52_AC23() throws {
        let table = try table()
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        let states = try XCTUnwrap(table["states"] as? [Any]), events = try XCTUnwrap(table["events"] as? [Any])
        XCTAssertEqual(cases.count, states.count * events.count, "the table is the whole state-by-event grid")
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the port against it, then update portedCases")
        for row in cases {
            let from = try state(row["state"]), on = try event(row["event"]), next = try state(row["next"])
            XCTAssertEqual(ChatTurn.transition(from, on), next, "\(from) + \(on)")
        }
    }

    /// The phone keeps the turn `answered` while the reply is saved.
    func testThePhoneOnlyRows_US52_AC23() {
        let rows: [(ChatTurn, ChatTurn.Event, ChatTurn)] = [
            (.idle(turn: 2), .stop, .idle(turn: 2)),
            (.sending(turn: 2), .stop, .idle(turn: 2)),
            (.streaming(turn: 2), .stop, .idle(turn: 2)),
            (.answered(turn: 2), .stop, .answered(turn: 2)),
            (.orphaned(turn: 2), .stop, .idle(turn: 2)),
            (.idle(turn: 2), .answered(turn: 2), .idle(turn: 2)),
            (.sending(turn: 2), .answered(turn: 2), .answered(turn: 2)),
            (.streaming(turn: 2), .answered(turn: 2), .answered(turn: 2)),
            (.streaming(turn: 2), .answered(turn: 1), .streaming(turn: 2)),
            (.orphaned(turn: 2), .answered(turn: 2), .orphaned(turn: 2)),
            (.answered(turn: 2), .answered(turn: 2), .answered(turn: 2)),
            (.answered(turn: 2), .send, .answered(turn: 2)),
            (.answered(turn: 2), .delta(turn: 2), .answered(turn: 2)),
            (.answered(turn: 2), .done(turn: 1), .answered(turn: 2)),
            (.answered(turn: 2), .done(turn: 2), .idle(turn: 2)),
            (.answered(turn: 2), .failed(turn: 2), .idle(turn: 2)),
            (.answered(turn: 2), .failed(turn: 3), .answered(turn: 2)),
            (.answered(turn: 2), .erase, .orphaned(turn: 2)),
            (.sending(turn: 3), .failed(turn: 2), .sending(turn: 3)),
        ]
        for (from, on, next) in rows { XCTAssertEqual(ChatTurn.transition(from, on), next, "\(from) + \(on)") }
    }

    func testWhatTheScreenReadsFromEachPhase_US52_AC23() {
        let phases: [(ChatTurn, busy: Bool, canStop: Bool, shows: Bool)] = [
            (.idle(turn: 2), false, false, false),
            (.sending(turn: 2), true, true, true),
            (.streaming(turn: 2), true, true, true),
            (.answered(turn: 2), true, false, true),
            (.orphaned(turn: 2), true, true, false),
        ]
        for (phase, busy, canStop, shows) in phases {
            XCTAssertEqual(phase.busy, busy, "\(phase) busy")
            XCTAssertEqual(phase.canStop, canStop, "\(phase) canStop")
            XCTAssertEqual(phase.shows(2), shows, "\(phase) shows its own turn")
            XCTAssertFalse(phase.shows(1), "\(phase) never shows an older turn")
        }
    }
}
