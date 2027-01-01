import SwiftUI
import XCTest
@testable import HealthRoadmap

final class ChatThreadReadTests: XCTestCase {
    typealias S = ChatThreadRead

    func testAQuestionWaitsWhileAReadIsUnderWayOrFailed_US52_AC17() {
        let states = [S.ready(attempt: 2), .loading(id: "c1", attempt: 2), .failed(id: "c1", attempt: 2)]
        XCTAssertEqual(states.map(\.canAsk), [true, false, false], "a question waits while a read is under way or failed")
    }

    private func folder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Chat Thread \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return folder
    }

    @MainActor
    func testAnUnreadableConversationIsAFailedStateNeverAnEmptyOne_US52_AC17() async throws {
        let folder = try folder()
        let file = folder.appending(path: "chat-history.json")
        let chat = ChatHistoryStore(engine: try HealthEngine(), folder: folder, deviceId: "test")
        await chat.record(ChatExchange(conversationId: "c1", isNew: true, userText: "Q", assistantText: "A.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        let saved = try Data(contentsOf: file)

        try Data("not json".utf8).write(to: file)
        let opened = await chat.open("c1").value
        XCTAssertNil(opened, "no conversation is drawn")
        guard case .failed(id: "c1", _) = chat.thread else { return XCTFail("\(chat.thread)") }
        XCTAssertFalse(chat.thread.canAsk, "no question goes without the conversation's turns")

        try saved.write(to: file)
        let again = await chat.open("c1").value
        XCTAssertEqual(again?.map(\.content), ["Q", "A."])
        XCTAssertTrue(chat.thread.canAsk)

        try Data("not json".utf8).write(to: file)
        _ = await chat.open("c1").value
        chat.leave()
        XCTAssertTrue(chat.thread.canAsk)
    }

    @MainActor
    func testALeftReadThatFailsLeavesNoFailure_US52_AC17() async throws {
        let folder = try folder()
        try Data("not json".utf8).write(to: folder.appending(path: "chat-history.json"))
        let chat = ChatHistoryStore(engine: try HealthEngine(), folder: folder, deviceId: "test")
        let loading = chat.open("c1")
        chat.leave()
        let late = await loading.value
        XCTAssertNil(late)
        XCTAssertTrue(chat.thread.canAsk, "the left read's failure never shows")
    }

    @MainActor
    func testHistoryListTable_US15_AC84() {
        typealias ListState = ChatHistoryStore.HistoryList
        let row = ChatConversation(id: "c1", title: "Q", createdAt: "", updatedAt: "")
        let states: [ListState] = [.loaded([row]), .unavailable]
        XCTAssertEqual(states.map { ListState.transition($0, .read(nil)) }, [.unavailable, .unavailable])
        XCTAssertEqual(states.map { ListState.transition($0, .read([row])) }, [.loaded([row]), .loaded([row])])
        XCTAssertEqual(states.map { ListState.transition($0, .deleting("c1")) }, [.loaded([]), .unavailable])
    }

    func testHistorySaveTable_US15_AC89() {
        typealias S = ChatHistorySave
        let states: [S] = [.unmarked, .saved, .unsaved]
        XCTAssertEqual(states.map { S.transition($0, .written) }, [.saved, .saved, .unsaved])
        XCTAssertEqual(states.map { S.transition($0, .failed) }, [.unsaved, .saved, .unsaved])
        XCTAssertEqual(states.map(\.notice), [nil, nil, "This reply was not saved to your chat history."])
        var transcript = ChatTranscript()
        let index = transcript.ask("Question")
        _ = transcript.finish(index, content: "Answer")
        transcript.lines[index].settle(.failed)
        _ = transcript.ask("Next")
        XCTAssertEqual(transcript.shown.map(\.save), [.unmarked, .unsaved, .unmarked])
        XCTAssertEqual(transcript.history.map(\.content).prefix(2), ["Question", "Answer"])
        XCTAssertNil(transcript.retryQuestion)
    }

    // Older engines omit `saved`. Read its absence as saved.
    func testRecordAnswerReadsSavedBesideValue_US15_AC108() throws {
        func read(_ json: String) throws -> ChatRecorded { try JSONDecoder().decode(ChatRecorded.self, from: Data(json.utf8)) }
        XCTAssertTrue(try read(#"{"ok":true,"value":"{}"}"#).holdsReply)
        XCTAssertTrue(try read(#"{"ok":true,"value":"{}","saved":true}"#).holdsReply)
        XCTAssertFalse(try read(#"{"ok":true,"value":"{}","saved":false}"#).holdsReply)
        XCTAssertEqual(try read(#"{"ok":true,"value":"{}","saved":false}"#).value, "{}")
    }

    @MainActor
    func testHistoryReadAndWriteOutcomes_US15_AC84_AC89() async throws {
        let folder = try folder()
        let file = folder.appending(path: "chat-history.json")
        let engine = try HealthEngine()
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "test")
        let question = ChatExchange(conversationId: "c1", isNew: true, userText: "Q", assistantText: "A", isFallback: false)
        let mark = ChatHistoryStore.erasures
        try Data([0xff]).write(to: file)
        await chat.refresh()
        XCTAssertEqual(chat.list.notice(.packaged), "Chat history unavailable")
        let unreadable = await chat.record(question, askedAt: mark)
        XCTAssertEqual(unreadable, .failed)
        XCTAssertEqual(try Data(contentsOf: file), Data([0xff]))
        try FileManager.default.removeItem(at: file)
        await chat.refresh()
        XCTAssertEqual(chat.list.notice(.packaged), "No saved conversations yet.")
        let missing = ChatHistoryStore(engine: engine, folder: folder.appending(path: "missing"), deviceId: "test")
        let unwritten = await missing.record(question, askedAt: mark)
        XCTAssertEqual(unwritten, .failed)
        let saved = await chat.record(question, askedAt: mark)
        XCTAssertEqual(saved, .written)
        XCTAssertNil(chat.list.notice(.packaged))
        await chat.delete("c1").value
        let refused = await chat.record(question, askedAt: mark)
        XCTAssertEqual(refused, .failed)
        XCTAssertTrue(chat.conversations.isEmpty)
    }

    /// Reads still work and writes fail, so each failed row comes back.
    @MainActor
    func testAChatWhoseDeleteFailsSaysSoUntilATryWorks_US52_AC17b() async throws {
        let folder = try folder()
        let file = folder.appending(path: "chat-history.json")
        let writes = { (on: Bool) in try FileManager.default.setAttributes([.posixPermissions: on ? 0o700 : 0o500], ofItemAtPath: folder.path(percentEncoded: false)) }
        let chat = ChatHistoryStore(engine: try HealthEngine(), folder: folder, deviceId: "test")
        for id in ["c1", "c2", "c3"] {
            await chat.record(ChatExchange(conversationId: id, isNew: true, userText: "Q", assistantText: "A", isFallback: false), askedAt: ChatHistoryStore.erasures)
        }
        try writes(false)
        for id in ["c1", "c2"] { await chat.delete(id).value }
        XCTAssertEqual(Set(chat.conversations.map(\.id)), ["c1", "c2", "c3"], "the rows come back")
        XCTAssertEqual(chat.undeleted, ["c1", "c2"], "each failed row, never the third")
        let list = ChatHistoryList(history: chat, open: { _ in }, activeId: "", startNew: {})
        XCTAssertEqual(Set(chat.conversations.filter { list.row($0).undeleted }.map(\.id)), ["c1", "c2"], "the line is in those two rows")
        await chat.refresh()
        XCTAssertEqual(chat.undeleted, ["c1", "c2"], "opening History again keeps the line")

        let again = chat.delete("c1")
        XCTAssertEqual(chat.undeleted, ["c2"], "a new try clears its own line at once")
        await again.value
        XCTAssertEqual(chat.undeleted, ["c1", "c2"], "and a second failure says it again")
        try writes(true)
        await chat.delete("c1").value
        XCTAssertEqual(chat.undeleted, ["c2"])
        XCTAssertEqual(Set(chat.conversations.map(\.id)), ["c2", "c3"])

        // A file that cannot be read, or that the engine cannot read, is never written over.
        for unread in [Data([0xff]), Data("not json".utf8)] {
            try unread.write(to: file)
            await chat.delete("c3").value
            XCTAssertEqual(chat.undeleted, ["c2", "c3"])
            XCTAssertEqual(chat.list.notice(.packaged), "Chat history unavailable")
            XCTAssertEqual(try Data(contentsOf: file), unread)
        }
    }

    /// The open list, and what it gives VoiceOver.
    @MainActor
    func testTheLineIsAnnouncedAsItAppearsAndOnlyThen_US52_AC17b() async throws {
        let folder = try folder()
        let file = folder.appending(path: "chat-history.json")
        let chat = ChatHistoryStore(engine: try HealthEngine(), folder: folder, deviceId: "test")
        for id in ["c1", "c2"] {
            await chat.record(ChatExchange(conversationId: id, isNew: true, userText: "Q", assistantText: "A", isFallback: false), askedAt: ChatHistoryStore.erasures)
        }
        let saved = try Data(contentsOf: file)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        var heard: [String] = [], windows: [UIWindow] = []
        defer { windows.forEach { $0.isHidden = true } }
        func openHistory() async throws {
            windows.append(UIWindow(windowScene: scene))
            windows.last?.rootViewController = UIHostingController(rootView: ChatHistoryList(history: chat, open: { _ in }, activeId: "", startNew: {}, announce: { heard.append($0) }))
            windows.last?.makeKeyAndVisible()
            try await Task.sleep(for: .milliseconds(300))
        }
        func says(_ times: Int, _ why: String) async throws {
            try await Task.sleep(for: .milliseconds(200))
            XCTAssertEqual(heard, Array(repeating: ChatHistoryRow.maybeKept, count: times), why)
        }
        try await openHistory()
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path(percentEncoded: false))
        await chat.delete("c1").value
        try await says(1, "the line appears")
        await chat.delete("c1").value
        try await says(2, "a second failure of the same chat")
        await chat.refresh()
        try await says(2, "a list read again")
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path(percentEncoded: false))
        try Data("not json".utf8).write(to: file)
        await chat.delete("c2").value
        XCTAssertEqual(chat.list.notice(.packaged), "Chat history unavailable")
        try await says(2, "no line is on screen")
        try saved.write(to: file)
        await chat.refresh()
        try await says(3, "both lines appear with the list")
        await chat.delete("c1").value
        XCTAssertEqual(chat.undeleted, ["c2"])
        try await says(3, "a delete that works")
        try await openHistory()
        try await says(3, "a line already there as History opens")
    }

    @MainActor
    func testTheLineIsUnderItsOwnRowInTheAppsWords_US52_AC17b() {
        let row = ChatConversation(id: "c1", title: "Thread A", createdAt: "", updatedAt: "")
        func height(_ undeleted: Bool) -> CGFloat {
            UIHostingController(rootView: ChatHistoryRow(conversation: row, undeleted: undeleted)).sizeThatFits(in: CGSize(width: 350, height: 800)).height
        }
        XCTAssertEqual(ChatHistoryRow.maybeKept, "This chat may not have been deleted. Please try again.")
        XCTAssertGreaterThan(height(true), height(false) + 10, "a line under the title")
    }

    @MainActor
    func testDeletingOnlyTheActiveConversationStartsNewChat_US15_AC108() async throws {
        let chat = ChatHistoryStore(engine: try HealthEngine(), folder: try folder(), deviceId: "test")
        var active = "c1"
        func save(_ id: String) async {
            await chat.record(ChatExchange(conversationId: id, isNew: true, userText: "Q", assistantText: "A", isFallback: false), askedAt: ChatHistoryStore.erasures)
        }
        await save(active)
        await save("c2")
        let list = ChatHistoryList(history: chat, open: { _ in }, activeId: active, startNew: { active = "new" })
        await list.delete("c2").value
        XCTAssertEqual(active, "c1")
        let deleting = list.delete("c1")
        XCTAssertEqual(active, "new")
        await deleting.value
        await save(active)
        XCTAssertEqual(chat.conversations.map(\.id), ["new"])
    }
}
