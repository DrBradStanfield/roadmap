import XCTest
@testable import HealthRoadmap

/// US-25 AC79: an erase from another device that this phone takes in erases the phone's saved
/// conversations, also when it arrives while the app was closed or is copied down by a Disconnect;
/// connecting or switching a record does not. RootView hands `ChatHistoryStore.followErase` the
/// record shown at launch and at each record change; `follow` below reads it the same way.
@MainActor
final class ChatEraseTests: XCTestCase {
    private var folder: URL!
    private let question = "Is my LDL of 4.2 high?"

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Chat Erase \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    // MARK: The rule

    func testTheTable_US25_AC79() {
        typealias C = ChatErase.Count
        let rows: [(String, String, String?, Int?, C?, Bool, ChatErase)] = [
            ("first launch: nothing counted yet", "phone", nil, 0, nil, true, .take),
            ("the same record, no erase since", "dropbox:A", nil, 2, C(source: "dropbox:A", epoch: 2), true, .none),
            ("the same record, erased elsewhere", "dropbox:A", nil, 3, C(source: "dropbox:A", epoch: 2), true, .erase),
            ("the phone's own record, erased", "phone", nil, 1, C(source: "phone", epoch: 0), true, .erase),
            ("connect: the phone's count, a cloud record at a higher epoch", "dropbox:A", nil, 5, C(source: "phone", epoch: 0), true, .take),
            ("switch: another provider's record at a higher epoch", "googleDrive:B", nil, 9, C(source: "dropbox:A", epoch: 2), true, .take),
            ("another account on the same provider at a higher epoch", "dropbox:C", nil, 9, C(source: "dropbox:A", epoch: 2), true, .take),
            ("disconnect with no copy: back on the phone's record", "phone", nil, 3, C(source: "dropbox:A", epoch: 2), true, .take),
            ("disconnect copied down the same record", "phone", "dropbox", 2, C(source: "dropbox:A", epoch: 2), true, .take),
            ("disconnect copied down an erase made elsewhere", "phone", "dropbox", 3, C(source: "dropbox:A", epoch: 2), true, .erase),
            ("an erase copied down from a cloud with no account on file", "phone", "dropbox", 3, C(source: "dropbox", epoch: 2), true, .erase),
            ("copied down from another provider than the one counted", "phone", "googleDrive", 3, C(source: "dropbox:A", epoch: 2), true, .take),
            ("a provider whose name only starts the same is not the one counted", "phone", "drop", 3, C(source: "dropbox:A", epoch: 2), true, .take),
            ("a lower epoch on the same source is another record", "dropbox:A", nil, 1, C(source: "dropbox:A", epoch: 2), true, .take),
            ("nothing open: the phone's copy while a cloud opens", "dropbox:A", nil, 3, C(source: "dropbox:A", epoch: 2), false, .none),
            ("no record drawn", "dropbox:A", nil, nil, C(source: "dropbox:A", epoch: 2), true, .none),
            ("nothing open, nothing counted", "", nil, nil, nil, false, .none),
        ]
        for (name, source, copiedFrom, epoch, counted, open, want) in rows {
            XCTAssertEqual(ChatErase.due(source: source, copiedFrom: copiedFrom, epoch: epoch, counted: counted, open: open), want, name)
        }
    }

    // MARK: From the record shown

    private struct App {
        let engine: HealthEngine
        let store: RecordStore
        let chat: ChatHistoryStore
    }

    /// The app's parts on the test folder: a new set is a relaunch.
    private func launch(_ engine: HealthEngine? = nil) throws -> App {
        let engine = try engine ?? HealthEngine()
        return App(engine: engine, store: try RecordStore(folder: folder, engine: engine, deviceId: "ios-test"),
                   chat: ChatHistoryStore(engine: engine, folder: folder, deviceId: "ios-test"))
    }

    /// A web record with a weight, as the cloud holds it.
    private func weighed(_ engine: HealthEngine) throws -> String {
        let json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web") }
        return try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: "2026-10-01"), to: json, now: .now, deviceId: "web") }.record)
    }

    /// Another device's erase of `record`: one eraseEpoch higher.
    private func erased(_ record: String, _ engine: HealthEngine) throws -> String {
        try engine.blocking { try $0.eraseOnPhone(recordJSON: record, historyJSON: nil, now: .now, deviceId: "web") }.record
    }

    /// Shows a cloud record drawn under `account` (CloudSync's link: provider and account).
    private func showCloud(_ app: App, _ record: String, account: String, session: Int, order: Int) async {
        app.store.link(.init(account: account, pending: PhoneFiles(record: nil, pending: nil)))
        await app.store.showCloud(HealthEngine.CloudView(record: record, erase: "e\(order)", session: session, order: order)).value
    }

    /// RootView.followChatErase's reading of the record shown: the store's account-scoped
    /// `recordSource`, ShownRecord's open and epoch, and the provider a Disconnect copied down from.
    @discardableResult
    private func follow(_ app: App, provider: String, session: Int?, connection: CloudConnection? = nil) async -> ChatErase {
        let (shown, source) = (ShownRecord(source: provider, shownSession: session, store: app.store), app.store.source.recordSource)
        let copiedFrom = if case .phone(_, let from)? = connection { from?.rawValue } else { String?.none }
        return await app.chat.followErase(source: source ?? "", copiedFrom: copiedFrom, epoch: shown.epoch, open: shown.open && source != nil)
    }

    private func save(_ chat: ChatHistoryStore, _ id: String, askedAt: Int = ChatHistoryStore.erasures) async -> ChatHistorySave.Event {
        await chat.record(ChatExchange(conversationId: id, isNew: true, userText: question, assistantText: "It is above target.", isFallback: false), askedAt: askedAt)
    }

    private var chatText: String { (try? String(contentsOf: folder.appending(path: "chat-history.json"), encoding: .utf8)) ?? "" }

    /// A Dropbox record drawn and counted, with one saved conversation.
    private func counted() async throws -> (App, String) {
        let app = try launch()
        let before = try weighed(app.engine)
        await showCloud(app, before, account: "dropbox:A", session: 1, order: 1)
        let taken = await follow(app, provider: "dropbox", session: 1)
        XCTAssertEqual(taken, .take)
        let saved = await save(app.chat, "c1")
        XCTAssertEqual(saved, .written)
        XCTAssertEqual(app.chat.conversations.map(\.id), ["c1"])
        return (app, before)
    }

    /// The history is empty, the old conversation opens to nothing, and the file no longer holds the words.
    private func assertErased(_ chat: ChatHistoryStore, file: StaticString = #filePath, line: UInt = #line) async {
        await chat.refresh()
        XCTAssertEqual(chat.conversations, [], "History lists nothing", file: file, line: line)
        let opened = await chat.open("c1").value
        XCTAssertTrue((opened ?? []).isEmpty, "the old conversation opens to nothing", file: file, line: line)
        XCTAssertFalse(chatText.contains(question), "the words are gone from the file", file: file, line: line)
    }

    func testARemoteEraseErasesTheSavedConversations_US25_AC79() async throws {
        let (app, before) = try await counted()

        await showCloud(app, try erased(before, app.engine), account: "dropbox:A", session: 1, order: 2)
        let due = await follow(app, provider: "dropbox", session: 1)

        XCTAssertEqual(due, .erase)
        await assertErased(app.chat)
        let again = await follow(app, provider: "dropbox", session: 1)
        XCTAssertEqual(again, .none, "the erase is counted once")
        let after = await save(app.chat, "c2")
        XCTAssertEqual(after, .written, "a question asked after the erase saves as usual")
    }

    func testARemoteEraseThatArrivedWhileTheAppWasClosedErasesThemAtLaunch_US25_AC79() async throws {
        let (first, before) = try await counted()
        let erasedRecord = try erased(before, first.engine)

        let app = try launch()
        let shownAtLaunch = await follow(app, provider: "dropbox", session: nil)
        XCTAssertEqual(shownAtLaunch, .none, "the phone's copy while the cloud opens counts nothing")
        await showCloud(app, erasedRecord, account: "dropbox:A", session: 1, order: 1)
        let due = await follow(app, provider: "dropbox", session: 1)

        XCTAssertEqual(due, .erase)
        await assertErased(app.chat)
    }

    func testConnectingOrSwitchingToARecordAtAnotherEpochKeepsTheHistory_US25_AC79() async throws {
        let app = try launch()
        let phone = await follow(app, provider: "", session: nil)
        XCTAssertEqual(phone, .take, "the phone's own record is counted at launch")
        let saved = await save(app.chat, "c1")
        XCTAssertEqual(saved, .written)
        let cloud = try erased(try erased(try weighed(app.engine), app.engine), app.engine)

        await showCloud(app, cloud, account: "dropbox:A", session: 1, order: 1)
        let connect = await follow(app, provider: "dropbox", session: 1)
        let higher = try erased(cloud, app.engine)
        await showCloud(app, higher, account: "googleDrive:B", session: 2, order: 2)
        let switched = await follow(app, provider: "googleDrive", session: 2)
        await showCloud(app, try erased(higher, app.engine), account: "googleDrive:C", session: 3, order: 3)
        let otherAccount = await follow(app, provider: "googleDrive", session: 3)

        XCTAssertEqual([connect, switched, otherAccount], [.take, .take, .take])
        await app.chat.refresh()
        XCTAssertEqual(app.chat.conversations.map(\.id), ["c1"], "History keeps the conversation")
        XCTAssertTrue(chatText.contains(question))
    }

    func testAReplyInFlightAcrossARemoteEraseIsNotSaved_US25_AC79() async throws {
        let (app, before) = try await counted()
        let askedAt = ChatHistoryStore.erasures

        await showCloud(app, try erased(before, app.engine), account: "dropbox:A", session: 1, order: 2)
        await follow(app, provider: "dropbox", session: 1)
        let late = await save(app.chat, "c-late", askedAt: askedAt)

        XCTAssertEqual(late, .failed, "the reply asked before the erase is not saved")
        await assertErased(app.chat)
    }

    // MARK: An erase a Disconnect copies down

    /// The phone counted Dropbox; the web erased it before the phone's next read; Disconnect copies
    /// the erased record down. The copy is still that record (`copiedFrom`), so the conversations go,
    /// and the count moves to the phone's own record.
    func testAnEraseCopiedDownByDisconnectErasesTheSavedConversations_US25_AC79() async throws {
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        addTeardownBlock { tokens.delete(.dropbox) }
        let dropbox = CloudSyncTests.FakeDropbox()
        StubHTTP.handler = { dropbox.answer($0) }
        let engine = try HealthEngine(session: StubHTTP.session())
        let before = try weighed(engine)
        dropbox.put(try XCTUnwrap(JSONSerialization.jsonObject(with: Data(before.utf8)) as? [String: Any]))
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let app = try launch(engine)
        let sync = CloudSync(engine: engine, store: app.store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        let taken = await follow(app, provider: "dropbox", session: sync.connection.shownSession, connection: sync.connection)
        XCTAssertEqual(taken, .take, "the Dropbox record is counted")
        let saved = await save(app.chat, "c1")
        XCTAssertEqual(saved, .written)

        dropbox.put(try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try erased(before, engine).utf8)) as? [String: Any]))
        let copied = await sync.disconnect()
        XCTAssertTrue(copied, "Disconnect copied the cloud's record down")
        guard case .phone(_, .dropbox?) = sync.connection else { return XCTFail("\(sync.connection)") }
        XCTAssertEqual(app.store.myData?.eraseEpoch, 1, "the copy holds the erase")
        let due = await follow(app, provider: "", session: nil, connection: sync.connection)

        XCTAssertEqual(due, .erase)
        await assertErased(app.chat)
        let again = await follow(app, provider: "", session: nil, connection: sync.connection)
        XCTAssertEqual(again, .none, "counted now under the phone's own record")
    }
}
