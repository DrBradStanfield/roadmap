import CryptoKit
import XCTest
@testable import HealthRoadmap

final class ChatPhoneTableTests: XCTestCase {
    private struct Row<State: Decodable>: Decodable {
        let state, next: State
        let event: Event
    }
    private struct Event: Decodable {
        let type: String
        let turn: Int?
        let fromEnd: Double?
    }
    private enum Unknown: Error { case name(String) }

    private func rows<S: Decodable>(_ name: String, _ count: Int, _ tableSHA256: String) throws -> [Row<S>] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), tableSHA256)
        let rows = try JSONDecoder().decode([Row<S>].self, from: data)
        XCTAssertEqual(rows.count, count)
        return rows
    }

    private struct Turn: Decodable {
        let phase: String
        let turn: Int
        func state() throws -> ChatTurn {
            switch phase {
            case "idle": .idle(turn: turn)
            case "sending": .sending(turn: turn)
            case "streaming": .streaming(turn: turn)
            case "answered": .answered(turn: turn)
            case "orphaned": .orphaned(turn: turn)
            default: throw Unknown.name(phase)
            }
        }
    }

    func testTurns() throws {
        let table: [Row<Turn>] = try rows("chat-phone-turn-cases", 75, "d3f548237b5818c0f7b325cc290ebeb568b245f390d7ef56627684b31f83b91f")
        for row in table {
            let event: ChatTurn.Event = switch row.event.type {
            case "send": .send
            case "erase": .erase
            case "stop": .stop
            case "delta": .delta(turn: try XCTUnwrap(row.event.turn))
            case "answered": .answered(turn: try XCTUnwrap(row.event.turn))
            case "done": .done(turn: try XCTUnwrap(row.event.turn))
            case "failed": .failed(turn: try XCTUnwrap(row.event.turn))
            default: throw Unknown.name(row.event.type)
            }
            XCTAssertEqual(try ChatTurn.transition(row.state.state(), event), try row.next.state())
        }
    }

    func testFollow() throws {
        func state(_ name: String) throws -> ChatFollow {
            switch name {
            case "following": .following
            case "reading": .reading
            default: throw Unknown.name(name)
            }
        }
        let table: [Row<String>] = try rows("chat-follow-cases", 56, "18144fe4922c2505b7e3e2cfe5172558deb4f164826796955fecac9b6cc9590c")
        for row in table {
            let event: ChatFollow.Event = switch row.event.type {
            case "toLatest": .toLatest
            case "up": .moved(.up, fromEnd: try XCTUnwrap(row.event.fromEnd))
            case "down": .moved(.down, fromEnd: try XCTUnwrap(row.event.fromEnd))
            case "none": .moved(.none, fromEnd: try XCTUnwrap(row.event.fromEnd))
            default: throw Unknown.name(row.event.type)
            }
            XCTAssertEqual(try ChatFollow.transition(state(row.state), event), try state(row.next))
        }
    }
}
