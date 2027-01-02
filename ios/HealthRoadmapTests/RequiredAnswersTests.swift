import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC64. Replay the engine's captured text with the types used by the generated doors.
final class RequiredAnswersTests: XCTestCase {
    private struct Capture: Decodable {
        let name: String
        let aboutPageFor: String
        let screenJson: String
        let historyJson: String
        let chatEditsJson: String
        let remindersJson: String
    }

    private func fixture(_ name: String, hash: String) throws -> Data {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), hash)
        return data
    }

    private func captures() throws -> [Capture] {
        let data = try fixture("required-answers", hash: "e817df7160060fcb8b0a56bffb928aa9d63843ab543adf860887a168fd6d4690")
        let rows = try JSONDecoder().decode([Capture].self, from: data)
        XCTAssertEqual(rows.map(\.name), ["empty", "typical", "long", "conventional", "erased", "full", "pressure", "labs", "waist"])
        return rows
    }

    private func read<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(text.utf8))
    }

    func testSettledChatAnswers_US25_AC72() async throws {
        let data = try fixture("chat-answers", hash: "a5c6de51862d13a0a7fbd84a60d8dfcf92a3e849b76b7b7a151bfa444243f274")
        let rows = try JSONDecoder().decode([String: String].self, from: data)
        let replies = try ["recorded", "list", "messages", "deleted", "refused"].map { try XCTUnwrap(rows[$0]) }
        let queue = String(decoding: try JSONEncoder().encode(replies), as: UTF8.self)
        let bundle = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: bundle, encoding: .utf8) + "\nHealthEngine.settledJson = (() => { const q = \(queue); return () => q.shift(); })();"
        let engine = try HealthEngine(source: source, sourceURL: nil, session: StubHTTP.session())
        try await engine.perform { engine in
            let exchange = ChatExchange(conversationId: "c1", isNew: true, userText: "Question", assistantText: "Answer", isFallback: true)
            let first = try engine.recordChatExchange(historyJSON: nil, exchange: exchange, now: .now, deviceId: "phone")
            XCTAssertTrue(first.holdsReply)
            let list = try engine.chatConversations(historyJSON: first.value, now: .now, deviceId: "phone")
            XCTAssertEqual(list.map(\.title), ["Question"])
            let messages = try engine.chatMessages(historyJSON: first.value, conversationId: "c1", now: .now, deviceId: "phone")
            XCTAssertEqual(messages.map(\.content), ["Question", "Answer"])
            XCTAssertEqual(messages.map(\.isFallback), [nil, true])
            let deleted = try engine.deleteChat(historyJSON: first.value, conversationId: "c1", now: .now, deviceId: "phone")
            let refused = try engine.recordChatExchange(historyJSON: deleted, exchange: exchange, now: .now, deviceId: "phone")
            XCTAssertEqual(refused.value, deleted)
            XCTAssertFalse(refused.holdsReply)
        }
    }

    func testPhoneEraseFields_US25_AC76() throws {
        XCTAssertEqual(try read(PhoneEraseAnswer.self, #"{"record":"file","chatHistory":"chat"}"#), PhoneEraseAnswer(record: "file", chatHistory: "chat"))
        XCTAssertEqual(try read(PhoneEraseAnswer.self, #"{"record":"file"}"#).record, "file")
        XCTAssertNil(try read(PhoneEraseAnswer.self, #"{"record":"file"}"#).chatHistory)
        XCTAssertNil(try read(PhoneEraseAnswer.self, #"{"record":"file","chatHistory":null}"#).chatHistory)
        XCTAssertThrowsError(try read(PhoneEraseAnswer.self, #"{"record":"file","chatHistory":false}"#))
        XCTAssertThrowsError(try read(PhoneEraseAnswer.self, #"{"chatHistory":"file"}"#))
    }

    func testChatFields_US25_AC72() throws {
        let message = #"{"id":"1","role":"later","content":"A","createdAt":"","isFallback":null,"notSaved":"left"}"#
        XCTAssertNil(try read(ChatMessage.self, message).isFallback)
        XCTAssertThrowsError(try read(ChatMessage.self, message.replacingOccurrences(of: "null", with: "1")))
        XCTAssertThrowsError(try read(ChatMessage.self, #"{"id":"1","content":"A","createdAt":""}"#))
        XCTAssertThrowsError(try read(ChatConversation.self, #"{"id":"1","title":"Q","createdAt":""}"#))
        XCTAssertTrue(try read(ChatRecorded.self, #"{"value":"file","extra":1}"#).holdsReply)
        XCTAssertTrue(try read(ChatRecorded.self, #"{"value":"file","saved":null}"#).holdsReply)
        XCTAssertThrowsError(try read(ChatRecorded.self, #"{"value":"file","saved":1}"#))
        XCTAssertThrowsError(try read(ChatRecorded.self, #"{"saved":true}"#))
    }

    func testCloudNews_US25_AC72() throws {
        struct Events: Decodable {
            let failed: String
            let synced: [String]
        }
        let data = try fixture("event-answers", hash: "53d295b96cec47d69d0ffdc2aa51f9f846d5b6b811cfb3a6d83a2099fb244de0")
        let events = try JSONDecoder().decode(Events.self, from: data)
        typealias News = HealthEngine.CloudNews
        guard case .failed(let problem) = News("failed", events.failed, order: 1) else { return XCTFail("Lost failure") }
        XCTAssertEqual(problem.kind, .tooNew)
        XCTAssertEqual(problem.eraseEpoch, 3)
        XCTAssertEqual(problem.phase, "open")
        XCTAssertEqual(events.synced.map { News("synced", $0, order: 2) }, [.synced, .syncedRead])
        XCTAssertEqual(News("synced", "later", order: 3), .synced)
        XCTAssertEqual(HealthEngine.readSyncedEvent("later"), .unknown("later"))
        let later = SyncProblem(json: #"{"kind":"later","eraseEpoch":4,"phase":false,"extra":1}"#)
        XCTAssertEqual(later.kind, .unreachable)
        XCTAssertEqual(later.eraseEpoch, 4)
        XCTAssertNil(later.phase)
        XCTAssertEqual(SyncProblem(json: #"{"kind":"busy"}"#).kind, .busy)
        let malformed = SyncProblem(json: #"{"kind":"sign-in","eraseEpoch":"4","phase":"open"}"#)
        XCTAssertEqual(malformed.kind, .signIn)
        XCTAssertNil(malformed.eraseEpoch)
        XCTAssertEqual(malformed.phase, "open")
    }

    func testAboutPageFor() throws {
        let links = try captures().map { try read(LibraryLink?.self, $0.aboutPageFor) }
        XCTAssertNil(links[0])
        XCTAssertEqual(links[1], LibraryLink(id: "cholesterol-apob", title: "Cholesterol and ApoB", label: "About Cholesterol and ApoB"))
    }

    func testScreen() throws {
        for row in try captures() {
            let screen = try read(ScreenAnswer.self, row.screenJson)
            XCTAssertEqual(screen.myData.unitSystem, row.name == "conventional" ? "conventional" : "si")
            XCTAssertFalse(screen.myData.vitals.isEmpty)
            switch screen.plan.state {
            case .needsDetails: XCTAssertTrue(["empty", "erased"].contains(row.name))
            case .planned(_, let sections):
                XCTAssertFalse(["empty", "erased"].contains(row.name))
                XCTAssertFalse(sections.isEmpty)
                // US-80: the US storefront's products are in the supplement list, not on the plan's cards.
                XCTAssertEqual(screen.myData.supplements.list?.value?.rows.contains { $0.product != nil }, row.name == "conventional")
            case .failed: XCTFail(row.name)
            }
        }
        let erased = try read(ScreenAnswer.self, try XCTUnwrap(captures().first { $0.name == "erased" }).screenJson)
        XCTAssertEqual(erased.erase?.hasPrefix("[1,\""), true, "the erase identity: its epoch and its time")
        let full = try read(ScreenAnswer.self, try XCTUnwrap(captures().first { $0.name == "full" }).screenJson).myData
        XCTAssertEqual(full.profile.alcohol?.value, .drinks)
        XCTAssertNotNil(full.egfr?.value?.previous)
        XCTAssertEqual(full.planRows?.value?.nonHdlOpens, "total_cholesterol")
        XCTAssertNotNil(full.psa.latest)
        XCTAssertEqual(full.supplements.active.count, 1)
        XCTAssertNotNil(full.supplements.stopped.first?.stoppedDay)
        XCTAssertEqual(full.screeningHistory?.value?["colorectal"]?.count, 1)
        let shelf = try XCTUnwrap(full.documents?.value)
        XCTAssertEqual(shelf.scans.map(\.id), ["scan-1"])
        XCTAssertEqual(shelf.others.map(\.id), ["letter-1"])
        XCTAssertEqual(shelf.scans[0].blocks?.blocks?.count, 7)
        XCTAssertNotNil(shelf.scans[0].original)
        XCTAssertNotNil(full.unreadableNote)
    }

    func testPlanFallbacksAndNewFieldKind() throws {
        let broken = try read(ScreenPlan.self, #"{"sections":[{}],"tiles":[]}"#)
        guard case .failed = broken.state else { return XCTFail("Unreadable cards") }
        let plain = try read(ScreenPlan.self, #"{"sections":[],"tiles":[{}],"topics":42,"screeningViews":null}"#)
        guard case .planned(let tiles, _) = plain.state else { return XCTFail("Readable cards") }
        XCTAssertTrue(tiles.isEmpty)
        XCTAssertNil(plain.topics)
        XCTAssertEqual(try read(FormField.self, #"{"kind":"later","extra":1}"#), .unknown("later"))
    }

    func testTwoUnknownFieldsOfOneKindKeepDistinctIds() throws {
        let fields = try read([FormField].self, #"[{"kind":"toggle","key":"a"},{"kind":"toggle","key":"b"},{"kind":"number","key":"toggle","label":"N","value":""}]"#)
        XCTAssertEqual(fields.identified.map(\.id), ["other:toggle:0", "other:toggle:1", "toggle"])
    }

    func testHistory() throws {
        let history = try captures().map { try read(MetricHistory.self, $0.historyJson) }
        XCTAssertEqual(history.map { $0.rows.count }, [0, 1, 730, 1, 0, 3, 3, 3, 2])
        XCTAssertEqual(history.map(\.unit), ["kg", "kg", "kg", "lbs", "kg", "mmol/L", "mmHg", "µg/L", ""])
        XCTAssertEqual(history[2].rows.last?.id, "weight-729")
        XCTAssertTrue(try XCTUnwrap(history[1].rows.first).isActive)
        XCTAssertEqual(history[5].medicationMarkers.map(\.id), ["statin-start"])
        XCTAssertEqual(history[5].rows.first { $0.id == "ldl-limit" }?.bound, 1)
        XCTAssertTrue(history[6].rows.contains { $0.systolicLimit != nil && $0.diastolicLimit != nil && $0.pairIds?.count == 2 })
        XCTAssertNotNil(history[7].unitsNote)
        XCTAssertNotNil(history[7].rows.first?.unit)
        XCTAssertNotNil(history[8].trend)
    }

    func testChatReviewAndMedicationEdit() throws {
        let previews = try captures().map { try read(ChatEditsPreview.self, $0.chatEditsJson) }
        XCTAssertNil(previews[0].medications)
        XCTAssertNil(previews[0].review)
        XCTAssertNotNil(previews[1].medications?.undo)
        XCTAssertEqual(previews[2].review?.seen, .array([.array([.string("ldl:2026-10-21"), .null])]))
        XCTAssertNil(previews[3].review?.lines.first?.replaces)
        XCTAssertNotNil(previews[4].review?.refusal)
        XCTAssertEqual(previews[4].medications?.lines.count, 1)
        XCTAssertNotNil(previews[5].review?.lines.first?.replaces)
        XCTAssertNotNil(previews[6].medications?.refusal)
        XCTAssertEqual(previews[6].medications?.lines.count, 0)
    }

    func testReminders() throws {
        let lists = try captures().map { try read(PhoneReminders.self, $0.remindersJson) }
        XCTAssertEqual(lists.map(\.eraseEpoch), [0, 0, 0, 0, 1, 0, 0, 0, 0])
        XCTAssertNil(lists[0].firstSeen)
        XCTAssertEqual(lists[1].notifications.first?.hour, 9)
        XCTAssertEqual(lists[4].firstSeen, [:])
    }
}
