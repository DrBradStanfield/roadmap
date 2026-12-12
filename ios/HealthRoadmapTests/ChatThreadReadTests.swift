import XCTest
@testable import HealthRoadmap

/// US-52 AC17 (root fix R29, lead C24): a saved conversation's read is one state, and a
/// read that fails is a failed state, never an empty conversation a question could go to.
final class ChatThreadReadTests: XCTestCase {
    typealias S = ChatThreadRead

    /// The transition table is generated from the web's chat-turn.ts (ChatThreadReadTableTests, US-52 AC18).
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

    /// A history file the engine cannot read answers a failed state, not an empty conversation;
    /// Try again once it reads opens the conversation, and New chat lets the failure go.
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
        let again = await chat.open("c1").value // Try again
        XCTAssertEqual(again?.map(\.content), ["Q", "A."])
        XCTAssertTrue(chat.thread.canAsk)

        try Data("not json".utf8).write(to: file)
        _ = await chat.open("c1").value
        chat.leave() // New chat
        XCTAssertTrue(chat.thread.canAsk)
    }

    /// A read the screen left (New chat while it ran) answers nothing and leaves no failure.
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

    // US-15 AC89. Each answer keeps its own outcome.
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

    // US-15 AC108: saved is optional beside value; an engine before it sends none, read as saved.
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
        XCTAssertEqual(chat.list.notice, "Chat history unavailable")
        let unreadable = await chat.record(question, askedAt: mark)
        XCTAssertEqual(unreadable, .failed)
        XCTAssertEqual(try Data(contentsOf: file), Data([0xff]))
        try FileManager.default.removeItem(at: file)
        await chat.refresh()
        XCTAssertEqual(chat.list.notice, "No saved conversations yet.")
        let missing = ChatHistoryStore(engine: engine, folder: folder.appending(path: "missing"), deviceId: "test")
        let unwritten = await missing.record(question, askedAt: mark)
        XCTAssertEqual(unwritten, .failed)
        let saved = await chat.record(question, askedAt: mark)
        XCTAssertEqual(saved, .written)
        XCTAssertNil(chat.list.notice)
        await chat.delete("c1").value
        let refused = await chat.record(question, askedAt: mark)
        XCTAssertEqual(refused, .failed)
        XCTAssertTrue(chat.conversations.isEmpty)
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
