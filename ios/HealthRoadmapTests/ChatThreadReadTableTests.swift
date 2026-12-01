import XCTest
@testable import HealthRoadmap

/// US-52 AC18: the phone's saved-conversation read (`ChatThreadRead`, a hand port) answers every
/// case of the table generated from the web's reference, chat-turn.ts `transition`
/// (packages/health-core/src/__fixtures__/chat-thread-read-cases.json, made by
/// chat-thread-read-cases.test.ts and copied here by ios/scripts/build-engine.mjs). An unknown
/// state or event name fails, and so does a case count other than this port's, so a stale or
/// grown table never passes unread.
final class ChatThreadReadTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// States times events this port was checked against; a table with more or fewer fails.
    private let portedCases = 27

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chat-thread-read-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? Row)
    }

    private func state(_ row: Any?) throws -> ChatThreadRead {
        let row = try XCTUnwrap(row as? Row, "a state")
        let attempt = try XCTUnwrap(row["attempt"] as? Int, "attempt")
        switch row["phase"] as? String {
        case "ready": return .ready(attempt: attempt)
        case "loading": return .loading(id: try XCTUnwrap(row["id"] as? String), attempt: attempt)
        case "failed": return .failed(id: try XCTUnwrap(row["id"] as? String), attempt: attempt)
        case let phase: throw Unknown.name("state \(phase ?? "nil")")
        }
    }

    private func event(_ row: Any?) throws -> ChatThreadRead.Event {
        let row = try XCTUnwrap(row as? Row, "an event")
        switch row["type"] as? String {
        case "open": return .open(id: try XCTUnwrap(row["id"] as? String))
        case "loaded": return .loaded(attempt: try XCTUnwrap(row["attempt"] as? Int))
        case "unreadable": return .unreadable(attempt: try XCTUnwrap(row["attempt"] as? Int))
        case "leave": return .leave
        case let type: throw Unknown.name("event \(type ?? "nil")")
        }
    }

    private enum Unknown: Error { case name(String) }

    func testEveryGeneratedCase_US52_AC18() throws {
        let table = try table()
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        let states = try XCTUnwrap(table["states"] as? [Any]), events = try XCTUnwrap(table["events"] as? [Any])
        XCTAssertEqual(cases.count, states.count * events.count, "the table is the whole state-by-event grid")
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the port against it, then update portedCases")
        for row in cases {
            let from = try state(row["state"]), on = try event(row["event"]), next = try state(row["next"])
            XCTAssertEqual(ChatThreadRead.transition(from, on), next, "\(from) + \(on)")
        }
    }
}
