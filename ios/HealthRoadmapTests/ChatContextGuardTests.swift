import XCTest
@testable import HealthRoadmap

/// Review R7 (US-25 AC18, US-52 AC5): the engine can be updated over the air, so the
/// chat context it hands Swift for our server is checked: a JSON object with a unit
/// system, under a size cap.
final class ChatContextGuardTests: XCTestCase {
    private func body(_ context: String) throws -> Data {
        try ChatClient.body(message: "Hi", conversationId: "c1", history: [], contextJSON: context)
    }

    func testTheEnginesContextIsSent() throws {
        let engine = try HealthEngine()
        let record = try engine.blocking { try $0.newRecord(now: .now, deviceId: "test") }
        let context = try engine.blocking { try $0.chatContext(recordJSON: record, now: .now, deviceId: "test") }
        let sent = try JSONSerialization.jsonObject(with: body(context)) as? [String: Any]
        XCTAssertNotNil(sent?["guestInputs"] as? [String: Any])
    }

    func testAContextOfAnotherShapeIsRefused() {
        for context in ["[1,2]", "\"text\"", "{}", #"{"unitSystem":5}"#, "not json"] {
            XCTAssertThrowsError(try body(context), context)
        }
    }

    /// Codex R3: only the keys chatContextOf produces leave the phone.
    func testAnUnknownKeyNeverLeavesThePhone() throws {
        let sent = try JSONSerialization.jsonObject(with: body(#"{"unitSystem":"si","sex":"male","record":{"measurements":[{"value":1}]}}"#)) as? [String: Any]
        let inputs = try XCTUnwrap(sent?["guestInputs"] as? [String: Any])
        XCTAssertEqual(inputs["unitSystem"] as? String, "si")
        XCTAssertEqual(inputs["sex"] as? String, "male")
        XCTAssertNil(inputs["record"], "the extra key was dropped")
        XCTAssertEqual(Set(inputs.keys), ["unitSystem", "sex"])
    }

    func testAnOversizedContextIsRefused() {
        let padding = String(repeating: "x", count: ChatClient.maxContextBytes)
        XCTAssertThrowsError(try body(#"{"unitSystem":"si","pad":"\#(padding)"}"#))
    }

    /// US-52 AC28: a question carries the latest 20 earlier turns, as the web sends (chat-api.ts).
    func testAQuestionCarriesTheLatestTwentyTurns() throws {
        let turns = (0..<22).map { ChatClient.Turn(role: $0 % 2 == 0 ? "user" : "assistant", content: "turn \($0)") }
        let body = try ChatClient.body(message: "Hi", conversationId: "c1", history: turns, contextJSON: #"{"unitSystem":"si"}"#)
        let sent = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        let history = try XCTUnwrap(sent["history"] as? [[String: String]])
        XCTAssertEqual(history.count, ChatLimits.maxHistoryMessages)
        XCTAssertEqual(history.first?["content"], "turn 2")
        XCTAssertEqual(history.last?["content"], "turn 21")
    }
}
