import UniformTypeIdentifiers
import UserNotifications
import XCTest
@testable import HealthRoadmap

/// US-25 AC16 (US-11 on the iPhone): "Delete all my data" and "Export my record".
/// The erase is the engine's: health-core's buildErasedFile on the phone's file,
/// RecordSession.deleteAllData with a cloud open (ios/engine/erase.ts, cloud.ts).
/// These tests pin what the app does around it: the web's order and guard, the
/// chat history, the reminders, and what the screen shows after.
@MainActor
final class DataEraserTests: XCTestCase {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    private var center: FakeNotificationCenter!
    private var health: FakeHealthStore!
    private var healthDefaults: UserDefaults!
    private let question = "Is my LDL of 4.2 high?"
    /// How many times the reminders asked for the record (the erase's reminders step).
    private var reminderReads = 0
    private struct NoRecord: Error {}

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Data Eraser \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
        center = FakeNotificationCenter()
        health = FakeHealthStore()
        healthDefaults = UserDefaults(suiteName: "test.\(UUID().uuidString)")
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
    }

    private struct App {
        let store: RecordStore
        let sync: CloudSync
        let chat: ChatHistoryStore
        let reminders: ReminderScheduler
        let eraser: DataEraser
        let health: AppleHealthSync
        let engine: HealthEngine
    }

    /// The app's parts, as AppParts makes them, on the test folder and the stub.
    private func app(connected: Bool, engine given: HealthEngine? = nil) throws -> App {
        if connected { try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider")) }
        let engine = try given ?? HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "ios-test")
        // HealthRoadmapApp's reminders read, counted.
        let reminders = ReminderScheduler(center: center, folder: folder, erasures: { store.erasures }) { [weak self] firstSeen in
            self?.reminderReads += 1
            guard let json = store.readable?.json else { throw NoRecord() }
            return try await engine.reminders(recordJSON: json, now: .now, deviceId: store.deviceId, firstSeen: firstSeen)
        }
        let appleHealth = AppleHealthSync(store: store, engine: engine, client: health, memory: HealthSyncMemory(defaults: healthDefaults))
        let eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: reminders, health: appleHealth, live: nil)
        return App(store: store, sync: sync, chat: chat, reminders: reminders, eraser: eraser, health: appleHealth, engine: engine)
    }

    private func record(days: [String]) throws -> [String: Any] {
        let engine = try HealthEngine()
        var json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        for day in days {
            json = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: day), to: json, now: .now, deviceId: "web") }.record)
        }
        return try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
    }

    private func object(_ json: String) -> [String: Any] {
        try! JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
    }

    private func epoch(_ record: [String: Any]) -> Int? {
        (record["meta"] as? [String: Any])?["eraseEpoch"] as? Int
    }

    private func rows(_ record: [String: Any]) -> Int {
        ((record["measurements"] as? [[String: Any]]) ?? []).count
    }

    private var phoneFile: URL { folder.appending(path: "health-roadmap.json") }
    private var chatFile: URL { folder.appending(path: "chat-history.json") }
    private var pendingMarker: URL { folder.appending(path: "sync-pending") }

    private func exists(_ url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
    }

    private func seedChat(_ chat: ChatHistoryStore) async {
        await chat.record(ChatExchange(conversationId: "c1", isNew: true, userText: question, assistantText: "It is above target.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(chat.conversations.count, 1)
    }

    // MARK: On the phone

    func testThePhoneEraseEmptiesTheRecordTheChatAndTheReminders() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.units("conventional")))
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 176, day: "2026-10-01")))
        await seedChat(app.chat)
        let optedIn = await app.reminders.optIn()
        XCTAssertTrue(optedIn)
        UserDefaults.standard.set(true, forKey: "welcomed")

        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }

        let onDisk = object(try String(contentsOf: phoneFile, encoding: .utf8))
        XCTAssertEqual(epoch(onDisk), 1, "the engine's erase: a higher eraseEpoch")
        XCTAssertEqual(rows(onDisk), 0)
        XCTAssertEqual(app.store.recordJSON, try String(contentsOf: phoneFile, encoding: .utf8), "the screen shows what is on disk")
        XCTAssertNil(app.store.myData?.vitals.first { $0.metric == "weight" }?.latest)
        XCTAssertEqual(app.store.erasures, 1, "views holding health data are told")
        XCTAssertEqual(app.store.myData?.unitSystem, "conventional", "the units are a setting, kept as the web keeps its unit preference")
        XCTAssertTrue(app.chat.conversations.isEmpty)
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the question is gone from the file")
        XCTAssertFalse(app.reminders.optedIn, "the epoch moved, so reminders are off")
        XCTAssertEqual(center.pending, [])
        XCTAssertTrue(UserDefaults.standard.bool(forKey: "welcomed"), "the welcome screen does not come back")
    }

    /// The break-it pass read the erased file's entry (title "", 0 messages) as a conversation
    /// left behind. It is the conversation's tombstone, kept so a copy of the file elsewhere
    /// (a cloud connected later, the website) cannot bring it back on merge; it holds no
    /// words of the person's. Every entry the erase leaves is one: deleted, no title, no messages.
    func testThePhoneEraseLeavesOnlyContentFreeTombstones_US11_AC2() async throws {
        let app = try app(connected: false)
        await seedChat(app.chat)
        await app.chat.record(ChatExchange(conversationId: "c2", isNew: true, userText: "Second question", assistantText: "Second answer.", isFallback: false), askedAt: ChatHistoryStore.erasures)

        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }

        let file = object(try String(contentsOf: chatFile, encoding: .utf8))
        let left = try XCTUnwrap(file["conversations"] as? [[String: Any]])
        XCTAssertEqual(left.count, 2)
        for entry in left {
            XCTAssertEqual(entry["deleted"] as? Bool, true)
            XCTAssertEqual(entry["title"] as? String, "")
            XCTAssertEqual((entry["messages"] as? [Any])?.count, 0)
            XCTAssertEqual(Set(entry.keys), ["id", "title", "createdAt", "updatedAt", "messages", "deleted"], "no other field carries content")
        }
        XCTAssertTrue(app.chat.conversations.isEmpty, "History lists nothing")
    }

    /// With no chat saved, the erase writes no chat file: an unanswered question leaves none.
    func testThePhoneEraseWithNoSavedChatWritesNoChatFile_US11_AC2() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 76, day: "2026-10-01")))
        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertFalse(exists(chatFile))
    }

    /// A newer app's record, with rows this version would refuse: its own refusal, never the
    /// separate question (US-25 AC68, US-11 AC9). Nothing changes, chat included.
    func testThePhoneEraseRefusesANewerAppsRecordAndChangesNothing_US25_AC68() async throws {
        let first = try app(connected: false)
        await seedChat(first.chat)
        try Data(newerRecord.utf8).write(to: phoneFile)
        let app = try app(connected: false)
        XCTAssertNotNil(app.store.problem)
        let chatBefore = try String(contentsOf: chatFile, encoding: .utf8)

        guard case .refused(let words) = await app.eraser.eraseAll() else { return XCTFail("a newer app's record must refuse the erase") }
        XCTAssertEqual(words, EraseText.unreadable)
        XCTAssertNil(app.eraser.localRemoval, "no question offers to remove a newer app's record")
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), newerRecord)
        XCTAssertEqual(try String(contentsOf: chatFile, encoding: .utf8), chatBefore)
    }

    // MARK: A phone-only record the app cannot interpret (US-25 AC68, H122)

    /// Written by a newer app (schema 999), its measurements in a shape this version refuses.
    private let newerRecord = #"{"schemaVersion":999,"measurements":{}}"#

    /// The erase stops to ask and changes nothing; the confirmation removes the file, erases the
    /// chat and runs the erase's other steps; a fresh record is shown.
    func testAnUninterpretableRecordGoesOnlyAfterItsOwnQuestion_US25_AC68() async throws {
        let first = try app(connected: false)
        await seedChat(first.chat)
        let optedIn = await first.reminders.optIn()
        XCTAssertTrue(optedIn)
        try Data("{ not a record".utf8).write(to: phoneFile)
        let app = try app(connected: false)
        await app.chat.refresh()
        let chatBefore = try String(contentsOf: chatFile, encoding: .utf8)

        let asked = await app.eraser.eraseAll()
        XCTAssertNil(asked, "no words yet: the erase stopped to ask")
        XCTAssertNotNil(app.eraser.localRemoval, "the Delete page asks its own question")
        XCTAssertFalse(app.eraser.erasing)
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), "{ not a record", "nothing removed before the confirmation")
        XCTAssertEqual(try String(contentsOf: chatFile, encoding: .utf8), chatBefore, "nor the chat")
        XCTAssertEqual(app.store.erasures, 0)

        guard case .erased(let words) = await app.eraser.removeLocal()?.value else { return XCTFail("the confirmed removal was refused") }
        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertNil(app.eraser.localRemoval)
        let onDisk = try String(contentsOf: phoneFile, encoding: .utf8)
        XCTAssertNotEqual(onDisk, "{ not a record")
        XCTAssertEqual(rows(object(onDisk)), 0, "a fresh record in its place")
        XCTAssertEqual(app.store.recordJSON, onDisk, "the screen shows what is on disk")
        XCTAssertNil(app.store.problem, "the record reads now")
        XCTAssertNotNil(app.store.myData)
        XCTAssertEqual(app.store.erasures, 1, "views holding health data are told")
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the chat is erased")
        XCTAssertTrue(app.chat.conversations.isEmpty)
        XCTAssertFalse(app.reminders.optedIn, "the reminders step ran")
        XCTAssertEqual(center.pending, [])
        app.eraser.seen()
        XCTAssertEqual(app.eraser.startsOver, 1, "the new-user questions start again, as after any erase")
    }

    /// A file that is not text at all is asked about and removed the same way.
    func testARecordThatIsNotTextIsAskedAboutToo_US25_AC68() async throws {
        try Data([0xFF, 0xFE, 0x00, 0x81]).write(to: phoneFile)
        let app = try app(connected: false)
        XCTAssertNotNil(app.store.problem)
        let asked = await app.eraser.eraseAll()
        XCTAssertNil(asked)
        XCTAssertNotNil(app.eraser.localRemoval)
        guard case .erased = await app.eraser.removeLocal()?.value else { return XCTFail("the confirmed removal was refused") }
        XCTAssertNil(app.store.problem)
    }

    /// Cancel leaves everything as it was, and the person may ask again.
    func testCancelOnTheQuestionChangesNothing_US25_AC68() async throws {
        try Data("{ not a record".utf8).write(to: phoneFile)
        let app = try app(connected: false)
        _ = await app.eraser.eraseAll()
        XCTAssertNotNil(app.eraser.localRemoval)
        app.eraser.seen() // Cancel
        XCTAssertNil(app.eraser.localRemoval)
        XCTAssertNil(app.eraser.removeLocal(), "nothing confirmed after Cancel")
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), "{ not a record")
        XCTAssertEqual(app.eraser.startsOver, 0)
        _ = await app.eraser.eraseAll()
        XCTAssertNotNil(app.eraser.localRemoval, "asked again")
    }

    /// The confirmation is for the bytes asked about: a file changed since refuses and stays.
    func testAFileChangedSinceTheQuestionIsNotRemoved_US25_AC68() async throws {
        try Data("{ not a record".utf8).write(to: phoneFile)
        let app = try app(connected: false)
        _ = await app.eraser.eraseAll()
        try Data("{ another bad record".utf8).write(to: phoneFile)
        guard case .refused(let words) = await app.eraser.removeLocal()?.value else { return XCTFail("a changed file must not be removed") }
        XCTAssertEqual(words, EraseText.unreadable)
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), "{ another bad record")
        XCTAssertEqual(app.store.erasures, 0)
    }

    /// Phone-only: a cloud connected since the question (the store's link) refuses the removal.
    func testACloudConnectedSinceTheQuestionRefusesTheRemoval_US25_AC68() async throws {
        let seeded = try app(connected: false)
        await seedChat(seeded.chat)
        try Data("{ not a record".utf8).write(to: phoneFile)
        let app = try app(connected: false)
        _ = await app.eraser.eraseAll()
        let chatBefore = try String(contentsOf: chatFile, encoding: .utf8)
        app.store.link(.init(account: "dropbox:A", pending: PhoneFiles(record: nil, pending: nil)))
        guard case .refused = await app.eraser.removeLocal()?.value else { return XCTFail("a connected cloud must refuse the removal") }
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), "{ not a record")
        XCTAssertEqual(try String(contentsOf: chatFile, encoding: .utf8), chatBefore)
    }

    /// With a cloud linked, the phone's unreadable file is never asked about.
    func testALinkedCloudIsNeverAskedAbout_US25_AC68() async throws {
        try Data("{ not a record".utf8).write(to: phoneFile)
        let app = try app(connected: false)
        app.store.link(.init(account: "dropbox:A", pending: PhoneFiles(record: nil, pending: nil)))
        let erased = await app.store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(erased, .unreadable)
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), "{ not a record")
    }

    // MARK: A chat file the erase cannot read (US-52 AC27)

    /// Not text, or text that is not a chat file: the erase removes it, says the chat is deleted,
    /// and History saves and lists again afterwards.
    func testThePhoneEraseRemovesAChatFileThatIsNotAChatFile_US52_AC27() async throws {
        try await phoneEraseRemoves(Data("{ not a chat file".utf8))
    }

    func testThePhoneEraseRemovesAChatFileThatIsNotText_US52_AC27() async throws {
        try await phoneEraseRemoves(Data([0xFF, 0xFE, 0x00, 0x81]))
    }

    private func phoneEraseRemoves(_ bytes: Data) async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        try bytes.write(to: chatFile)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertFalse(exists(chatFile), "the file the erase could not read is gone")
        await seedChat(app.chat) // History saves and lists again
    }

    /// Only an erase removes it: a swipe-delete and a reply leave a chat file the engine cannot read.
    func testAReplyOrASwipeLeavesAnUnreadableChatFile_US52_AC27() async throws {
        let app = try app(connected: false)
        try Data("{ not a chat file".utf8).write(to: chatFile)
        await app.chat.delete("c1").value
        await app.chat.record(ChatExchange(conversationId: "c2", isNew: true, userText: "Q", assistantText: "A.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(try String(contentsOf: chatFile, encoding: .utf8), "{ not a chat file")
    }

    // MARK: In the cloud

    func testTheCloudEraseWritesTheEraseIntoTheCloudFileAndLeavesThePhoneOnlyTheErasedCopy() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let emailFile = folder.appending(path: "sync-account-email")
        try Data("brad@example.com".utf8).write(to: emailFile)
        let app = try app(connected: true)
        await app.sync.start()
        XCTAssertNotNil(app.store.cloudErase)
        XCTAssertEqual(app.sync.accountEmail, "brad@example.com")
        await seedChat(app.chat)

        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }

        // US-25 AC11e (2026-10-22): the connected account's email goes with the erase.
        XCTAssertNil(app.sync.accountEmail)
        XCTAssertFalse(exists(emailFile))

        XCTAssertEqual(epoch(dropbox.record), 1, "the file stays in Dropbox, with the erase in it")
        XCTAssertEqual(rows(dropbox.record), 0)
        XCTAssertEqual(epoch(object(app.store.recordJSON)), 1)
        XCTAssertEqual(epoch(object(try String(contentsOf: phoneFile, encoding: .utf8))), 1, "the phone's copy is the erased record")
        XCTAssertFalse(exists(pendingMarker), "nothing waits for the cloud")
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question))
        XCTAssertEqual(app.store.erasures, 1)
        guard case .synced = app.sync.status else { return XCTFail("status is \(app.sync.status)") }
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-05")), "a new value after the erase saves")
    }

    func testTheCloudEraseTombstonesTheChatHistoryTheWebsiteSavedInTheCloud() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let websiteQuestion = "A question asked on the website"
        let now = "2026-10-20T08:00:00.000Z"
        dropbox.chat = (#"{"schemaVersion":1,"conversations":[{"id":"w1","title":"\#(websiteQuestion)","createdAt":"\#(now)","updatedAt":"\#(now)","messages":[{"id":"u-1","role":"user","content":"\#(websiteQuestion)","createdAt":"\#(now)"}]}],"meta":{"updatedAt":"\#(now)","lamport":1,"lastDeviceId":"web"}}"#, 1)
        let app = try app(connected: true)
        await app.sync.start()
        await seedChat(app.chat)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertTrue(words.contains("website chat history in Dropbox is deleted"), words)
        let cloudChat = try XCTUnwrap(dropbox.chat).text
        XCTAssertFalse(cloudChat.contains(websiteQuestion), "the website's chat in Dropbox is tombstoned")
        let conversations = try XCTUnwrap(object(cloudChat)["conversations"] as? [[String: Any]])
        func isContentFreeTombstone(_ c: [String: Any]) -> Bool {
            c["deleted"] as? Bool == true && c["title"] as? String == "" && (c["messages"] as? [Any])?.isEmpty == true
        }
        // Every conversation that was there before the erase is tombstoned, by id.
        let before = conversations.filter { ($0["id"] as? String) == "w1" }
        XCTAssertEqual(before.count, 1, "the website's conversation is kept as a tombstone")
        XCTAssertTrue(before.allSatisfy(isContentFreeTombstone), "w1: deleted, no title, no messages")
        // The erase adds exactly one marker (67b0b7837, PR 1368; US-11 AC2h): a
        // born-deleted conversation whose id starts "erase:", empty title, no messages.
        let markers = conversations.filter { ($0["id"] as? String)?.hasPrefix("erase:") == true }
        XCTAssertEqual(markers.count, 1, "one erase marker")
        XCTAssertTrue(markers.allSatisfy(isContentFreeTombstone), "the marker: deleted, empty title, no messages")
        XCTAssertEqual(conversations.count, before.count + markers.count, "no other conversation")
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the phone's own chat is erased as before")
        XCTAssertEqual(epoch(dropbox.record), 1)
    }

    /// Adversary R1/R2: a cloud chat file the app cannot erase never blocks the
    /// phone's chat erase, and the words say the website's conversations may not have been deleted.
    func testACloudChatTheAppCannotEraseStillErasesThePhoneChatAndSaysSo() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        dropbox.chat = ("{not json", 1)
        let app = try app(connected: true)
        await app.sync.start()
        await seedChat(app.chat)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        // A file the app cannot read will not mend on a retry, so the words name the way out (M1).
        XCTAssertTrue(words.contains("chat history in Dropbox could not be read, so it is still there"), words)
        XCTAssertTrue(words.contains("delete chat-history.json in Dropbox"), words)
        XCTAssertFalse(words.contains("Try again"), words)
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the phone's chat is erased")
        XCTAssertEqual(dropbox.chat?.text, "{not json")
        XCTAssertEqual(epoch(dropbox.record), 1)
    }

    func testAnUnreachableCloudErasesNothingAndSaysSo() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        await seedChat(app.chat)
        let chatBefore = try String(contentsOf: chatFile, encoding: .utf8)
        let cloudBefore = dropbox.file!.text
        dropbox.online = false

        guard case .refused(let message) = await app.eraser.eraseAll() else { return XCTFail("nothing may be deleted") }
        XCTAssertEqual(message, EraseText.unreachable(.dropbox), "the engine's typed reason picks the words, never its sentence")
        XCTAssertEqual(dropbox.file!.text, cloudBefore)
        XCTAssertEqual(try String(contentsOf: chatFile, encoding: .utf8), chatBefore)
        XCTAssertEqual(rows(object(app.store.recordJSON)), 1)
        XCTAssertEqual(app.store.erasures, 0)
    }

    /// US-11 AC19, US-25 AC16 (leads M6, S58a): an erase that did not land says what the engine's typed
    /// answer names. The reason, not the engine's sentence, picks the unreachable words; any other
    /// says the shared sentence the engine sends, then the website's chat when that step deleted it.
    func testARefusedCloudEraseSaysTheEnginesTypedOutcome_US11_AC19() throws {
        let notSaved = "Your health record was not deleted: the erase could not be saved. Your chat history was deleted. Try again."
        let unreachable = "Your cloud storage could not be reached, so nothing was deleted. Try again once it answers."
        func words(_ json: String, chatErased: Bool = false) throws -> String {
            EraseText.refused(try HealthEngine.readCloudErase(json), chatErased: chatErased, provider: .dropbox)
        }
        // Unreachable: the app's own words, whatever the engine's sentence says.
        XCTAssertEqual(try words(#"{"success":false,"erased":false,"error":"Reworded.","reason":"unreachable","words":"Reworded."}"#),
                       EraseText.unreachable(.dropbox))
        // Put back after the chat step: the shared sentence, then the website's chat.
        XCTAssertEqual(try words(#"{"success":false,"erased":false,"chatErased":true,"cloudChatErased":true,"reason":"not-saved","words":"\#(notSaved)"}"#, chatErased: true),
                       notSaved + " Any website chat history in Dropbox was deleted.")
        XCTAssertEqual(try words(#"{"success":false,"erased":false,"chatErased":true,"reason":"not-saved","words":"\#(notSaved)"}"#, chatErased: true),
                       notSaved)
        // Words that merely contain "could not be reached" under another reason are said as sent.
        XCTAssertEqual(try words(#"{"success":false,"erased":false,"error":"\#(unreachable)","reason":"failed","words":"\#(unreachable)"}"#),
                       unreachable)
        // An answer with none of the typed fields: the words before them.
        XCTAssertEqual(try words(#"{"success":false,"erased":false,"error":"Saving failed.","chatErased":true}"#, chatErased: true),
                       "Your record was not erased. Saving failed. Your chat history was deleted.")
    }

    /// US-11 AC19 (lead S58a), end to end through the eraser: Dropbox refuses the record as full and the
    /// phone's folder is read-only, so the erase lands nowhere after its chat step and is put back. The
    /// phone never wrote its erased chat file, so the words never say its chat history was deleted, and
    /// the file keeps its bytes. Here the chat file is not UTF-8, so the engine is never asked to write it.
    func testAPutBackEraseWithAChatFileThatIsNotTextNeverSaysTheChatWasDeleted_US11_AC19() async throws {
        try await putBackLeavesTheChat { _ in try Data([0xFF, 0xFE, 0x00, 0x81]).write(to: self.chatFile) }
    }

    /// The same, with a chat the phone can read: its write of the erased file is refused (keepChat false).
    func testAPutBackEraseWhosePhoneChatWriteFailedNeverSaysTheChatWasDeleted_US11_AC19() async throws {
        try await putBackLeavesTheChat { app in await self.seedChat(app.chat) }
    }

    private func putBackLeavesTheChat(_ seed: (App) async throws -> Void) async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        try await seed(app)
        let chatBefore = try Data(contentsOf: chatFile)
        let cloudBefore = dropbox.file!.text
        // Dropbox refuses the record outright (AC35's full store: nothing was written).
        let fake = dropbox!
        StubHTTP.handler = { request in
            let arg = (try? JSONSerialization.jsonObject(with: Data((request.headers["dropbox-api-arg"] ?? "{}").utf8))) as? [String: Any]
            guard request.url.path.hasSuffix("/files/upload"), arg?["path"] as? String == "/health-roadmap.json" else { return fake.answer(request) }
            return .init(status: 409, body: Data(#"{"error_summary":"path/insufficient_space/.."}"#.utf8))
        }
        let path = folder.path(percentEncoded: false)
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path) }

        guard case .refused(let words) = await app.eraser.eraseAll() else { return XCTFail("an erase that landed nowhere is refused") }

        XCTAssertEqual(words, "Your health record was not deleted: the erase could not be saved. Try again. Any website chat history in Dropbox was deleted.")
        XCTAssertEqual(try Data(contentsOf: chatFile), chatBefore, "the phone's chat file keeps its bytes")
        XCTAssertEqual(dropbox.file!.text, cloudBefore, "the cloud record is as it was")
        XCTAssertEqual(app.store.erasures, 0)
    }

    func testConnectedWithNoOpenSessionRefusesAsTheWebDoes() async throws {
        StubHTTP.handler = { _ in .init(offline: true) }
        let app = try app(connected: true)
        await app.sync.start()
        XCTAssertNil(app.store.cloudErase, "the screen fell back to the phone's file")
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-06")))
        let before = try String(contentsOf: phoneFile, encoding: .utf8)

        guard case .refused = await app.eraser.eraseAll() else { return XCTFail("a phone that cannot read the cloud cannot list what it erases") }
        XCTAssertEqual(try String(contentsOf: phoneFile, encoding: .utf8), before)
    }

    func testAnEraseTheCloudCouldNotTakeIsShownKeptPendingAndSentLater() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        let fake = dropbox!
        StubHTTP.handler = { $0.url.path.hasSuffix("/files/upload") ? .init(offline: true) : fake.answer($0) }

        guard case .notSent = await app.eraser.eraseAll() else { return XCTFail("the erase is made here but not sent") }
        XCTAssertEqual(epoch(object(app.store.recordJSON)), 1, "the screen shows the erased record")
        XCTAssertTrue(exists(pendingMarker), "the erase waits on the phone")
        XCTAssertEqual(rows(dropbox.record), 1)

        StubHTTP.handler = { fake.answer($0) }
        await app.sync.background()
        XCTAssertEqual(epoch(dropbox.record), 1, "the next save sends it")
        XCTAssertEqual(rows(dropbox.record), 0)
    }

    func testR2ADisconnectDuringACloudEraseWaitsItsTurnAndTheEraseLands() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        dropbox.downloadDelay = 0.3
        let erase = Task { await app.eraser.eraseAll() }
        try await Task.sleep(for: .milliseconds(50))
        let copied = await app.sync.disconnect()
        XCTAssertFalse(copied, "Disconnect is refused while the erase runs")
        XCTAssertNotNil(app.sync.provider, "still connected")
        guard case .erased = await erase.value else { return XCTFail("the erase finishes") }
        XCTAssertEqual(epoch(dropbox.record), 1)
        XCTAssertEqual(epoch(object(app.store.recordJSON)), 1, "the screen shows the erase")
        XCTAssertFalse(app.sync.eraseRunning(), "Disconnect is back once the erase's words show")
    }

    func testN1AnAnswerThatStartedBeforeTheEraseIsNeverSavedAfterIt() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        await seedChat(app.chat)
        // ChatView's own store, apart from the eraser's, as in the app.
        let screen = ChatHistoryStore(engine: try HealthEngine(), folder: folder, deviceId: "ios-test")
        let askedAt = ChatHistoryStore.erasures
        // The answer lands between the chat write and the end of the erase: a new
        // conversation, so no tombstone of its own guards it.
        let fake = dropbox!
        var landed = false
        StubHTTP.handler = { request in
            if request.url.path.hasSuffix("/files/upload"), !landed {
                landed = true
                let saved = DispatchSemaphore(value: 0)
                Task { @MainActor in
                    await screen.record(ChatExchange(conversationId: "c-new", isNew: true, userText: self.question, assistantText: "Answer.", isFallback: false), askedAt: askedAt)
                    saved.signal()
                }
                saved.wait()
            }
            return fake.answer(request)
        }
        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertTrue(landed)
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the late answer was not saved")
        // A question asked after the erase saves as usual.
        await screen.record(ChatExchange(conversationId: "c-after", isNew: true, userText: "Later", assistantText: "Answer.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(screen.conversations.count, 1)
    }

    // MARK: An erase that began, then was refused (US-11 AC2h)

    /// A reply asked before a refused erase began is not saved, and the file is not touched;
    /// a reply asked after it saves as usual. The web's `eraseBegan` order (roadmap-data.ts deleteUserData).
    private func aReplyAskedBeforeARefusedEraseIsDropped(_ app: App) async throws {
        await seedChat(app.chat)
        let before = try Data(contentsOf: chatFile)
        let askedAt = ChatHistoryStore.erasures

        guard case .refused = await app.eraser.eraseAll() else { return XCTFail("the erase must be refused") }
        app.eraser.seen()
        let late = await app.chat.record(ChatExchange(conversationId: "c-late", isNew: true, userText: "Asked before", assistantText: "Answer.", isFallback: false), askedAt: askedAt)

        XCTAssertEqual(late, .failed, "the reply asked before the erase began is not saved")
        XCTAssertEqual(try Data(contentsOf: chatFile), before, "the chat file is as it was")
        let after = await app.chat.record(ChatExchange(conversationId: "c-after", isNew: true, userText: "Asked after", assistantText: "Answer.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(after, .written, "a reply asked after the refused erase saves")
        XCTAssertEqual(Set(app.chat.conversations.map(\.id)), ["c1", "c-after"])
    }

    func testAReplyAskedBeforeARefusedCloudEraseIsNotSaved_US11_AC2h() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        dropbox.online = false
        try await aReplyAskedBeforeARefusedEraseIsDropped(app)
    }

    func testAReplyAskedBeforeARefusedPhoneEraseIsNotSaved_US11_AC2h() async throws {
        try Data(newerRecord.utf8).write(to: phoneFile)
        let app = try app(connected: false)
        XCTAssertNotNil(app.store.problem, "the phone's record cannot be read, so the erase is refused (.unreadable)")
        try await aReplyAskedBeforeARefusedEraseIsDropped(app)
    }

    // MARK: A reply that does not all read (US-25 AC16h, lead S49)

    /// The bundled engine on the stub. The cloud erase runs as it is; `__eraseReply`, when set,
    /// rewrites the reply it answers, as a reply Swift cannot fully read.
    private func replyRewritingEngine(_ rewrite: String) throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__eraseReply = \(rewrite);
        HealthEngine = Object.assign({}, HealthEngine, { cloudErase: (door => async function () {
          const a = await door.apply(this, arguments); return a.ok ? { ok: true, value: JSON.stringify(__eraseReply(JSON.parse(a.value))) } : a;
        })(HealthEngine.cloudErase) });

        """
        return try HealthEngine(source: source, sourceURL: url, session: StubHTTP.session())
    }

    /// A connected app with a weight in Dropbox, after `start`.
    private func connectedApp(rewrite: String) async throws -> App {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true, engine: try replyRewritingEngine(rewrite))
        await app.sync.start()
        return app
    }

    /// On main the reply's decode threw after the engine had erased: the person heard the
    /// erase was refused, the store kept the pre-erase record, and Health and the reminders
    /// were skipped. Now the erase is held with no record, the steps after it run, and nothing
    /// outside the store can read the record it replaced (S52), so the "erased" words are true.
    func testAnEraseWhoseRecordDoesNotReadIsHeldAndTheStepsAfterItRun_US25_AC16h() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, view: 'not a view' })")
        await seedChat(app.chat)
        await app.health.connect()
        let optedIn = await app.reminders.optIn()
        XCTAssertTrue(optedIn)
        XCTAssertNotNil(app.reminders.reminders, "the reminders read the record before the erase")
        let (erasures, reads) = (app.store.erasures, reminderReads)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertEqual(epoch(dropbox.record), 1, "the engine erased the cloud file")
        XCTAssertEqual(app.store.erasures, erasures + 1, "the store took the erase in")
        XCTAssertTrue(app.store.predatesErase, "held: the record shown predates the erase")
        XCTAssertEqual(health.ownDeletes, 1, "the Apple Health step ran")
        XCTAssertTrue(words.contains("Apple Health is disconnected"), words)
        XCTAssertGreaterThan(reminderReads, reads, "the reminders step ran")
        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        // Nothing reads the record the erase replaced (S52).
        XCTAssertNil(app.store.readable, "no reader gets the pre-erase record: ChatView refuses its context (ContextRefused)")
        XCTAssertNil(app.store.myData, "My data shows no pre-erase rows")
        XCTAssertNil(app.reminders.reminders, "the reminders read nothing")
        XCTAssertEqual(center.pending, [], "no reminder is pending")
    }

    /// Lead H130 (US-72 AC10): the cloud erase hands Apple Health the eraseEpoch its own answer names,
    /// which the erase's record may no longer show (a reopen during the erase). Pinned with an answer
    /// whose view names 7, so only that hand-over can put 7 in Apple Health's memory.
    func testTheCloudEraseTellsAppleHealthTheEpochItsAnswerNames_H130() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, view: { ...a.view, eraseEpoch: 7 } })")
        let source = try XCTUnwrap(app.store.recordSource)

        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertEqual(epoch(dropbox.record), 1, "the engine erased the cloud file")
        XCTAssertEqual(HealthSyncMemory(defaults: healthDefaults).eraseSeen, EraseSeen(epoch: 7, source: source))
    }

    /// The chat flag does not read, but the phone's chat was deleted: the words say so. On main
    /// the decode threw and the erase was called refused.
    func testAnUnreadableChatFlagStillSaysTheDeletedChatIsDeleted_US25_AC16h() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, chatErased: 'yes' })")
        await seedChat(app.chat)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertFalse(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the chat was deleted")
    }

    /// With no chat on the phone there is nothing left on it: an unreadable flag must not say
    /// the chat is still there. On main the decode threw and the erase was called refused.
    func testAnUnreadableChatFlagWithNoChatSaysNothingIsLeft_US25_AC16h() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, chatErased: 'yes' })")

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertFalse(words.contains("could not be deleted"), words)
    }

    /// The phone's chat file cannot be read: since US-52 AC27 a cloud erase that landed removes it,
    /// as the phone erase does, whatever the reply's flag says. Before, the erase left it and said so.
    func testAChatFileTheCloudEraseCannotReadIsRemoved_US52_AC27() async throws {
        try await cloudEraseRemoves(Data("{ not a chat file".utf8))
    }

    func testAChatFileThatIsNotTextIsRemovedByTheCloudErase_US52_AC27() async throws {
        try await cloudEraseRemoves(Data([0xFF, 0xFE, 0x00, 0x81]))
    }

    private func cloudEraseRemoves(_ bytes: Data) async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, chatErased: false })")
        await seedChat(app.chat)
        try bytes.write(to: chatFile)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertFalse(exists(chatFile), "the file the erase could not read is gone")
    }

    /// The phone refuses to write the erased chat (its folder is read-only), and the reply claims
    /// the chat went: the words follow the phone's own answer. On main they took the reply's flag.
    func testAChatThePhoneCouldNotWriteIsNeverClaimed_US25_AC16h() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, chatErased: true })")
        await seedChat(app.chat)
        let path = folder.path(percentEncoded: false)
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path) }

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertFalse(words.contains("chat history and reminders are deleted"), words)
        XCTAssertTrue(words.contains("Your chat history could not be deleted"), words)
        XCTAssertTrue(try String(contentsOf: chatFile, encoding: .utf8).contains(question), "the chat is still on the phone")
    }

    /// An empty chat file holds nothing, so nothing is left: an unreadable flag must not say the
    /// chat is still there. On main the decode threw and the erase was called refused.
    func testAnEmptyChatFileWithAnUnreadableFlagSaysNothingIsLeft_US25_AC16h() async throws {
        let app = try await connectedApp(rewrite: "a => ({ ...a, chatErased: 'yes' })")
        try Data().write(to: chatFile)

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase landed, so it was not refused") }

        XCTAssertTrue(words.contains("chat history and reminders are deleted"), words)
        XCTAssertFalse(words.contains("could not be deleted"), words)
    }

    // MARK: Apple Health (D6)

    func testTheEraseDeletesTheSamplesThisAppWroteToAppleHealthAndForgetsThem() async throws {
        let app = try app(connected: false)
        await app.health.connect()
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        await app.health.refresh()
        XCTAssertFalse(health.saved.isEmpty, "the typed weight went out to Health")
        XCTAssertNotNil(healthDefaults.dictionary(forKey: "appleHealth.written"))

        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertEqual(health.ownDeletes, 1, "the app's own samples are deleted from Health")
        XCTAssertNil(healthDefaults.dictionary(forKey: "appleHealth.written"), "and their written versions forgotten")
        XCTAssertFalse(words.contains("Apple Health could not"), words)
    }

    /// US-56 AC2 (Brad 2026-10-27): the erase deletes the kept Apple Health readings and empties the cards.
    func testTheEraseDeletesTheKeptAppleHealthReadings_US56_AC2() async throws {
        let app = try app(connected: false)
        let kept = try LiveHealth.keptFile(in: folder)
        let store = FakeLiveStore(due: false)
        store.fill(now: .now)
        let live = LiveHealth(store: store, calendar: Calendar(identifier: .gregorian), kept: kept)
        await live.refresh()
        XCTAssertFalse(live.cards.isEmpty)
        let eraser = DataEraser(store: app.store, sync: app.sync, chat: app.chat, reminders: app.reminders, health: app.health, live: live)
        guard case .erased = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertTrue(live.cards.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: kept.path(percentEncoded: false)))
    }

    func testAnAppleHealthDeleteThatFailsIsSaidAndTheRecordIsStillErased() async throws {
        let app = try app(connected: false)
        await app.health.connect()
        health.deleteFails = true
        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the record erase still stands") }
        XCTAssertTrue(words.contains("Apple Health could not"), words)
        XCTAssertEqual(epoch(object(app.store.recordJSON)), 1)
    }

    func testWithAppleHealthNeverConnectedNothingIsAskedOfIt() async throws {
        let app = try app(connected: false)
        guard case .erased = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertEqual(health.ownDeletes, 0)
    }

    // MARK: Reminders, before the Apple Health step (S68)

    /// US-25 AC73 (lead S68; US-11 AC4): once an erase lands, the pending reminder notifications and
    /// the opt-in are gone before the Apple Health step starts, not after it. Held on that step here.
    func testThePhoneEraseClearsTheRemindersBeforeTheAppleHealthStep_S68() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        try await remindersClearBeforeTheHealthStep(app)
    }

    func testTheCloudEraseClearsTheRemindersBeforeTheAppleHealthStep_S68() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        try await remindersClearBeforeTheHealthStep(app)
    }

    /// A refused erase changed nothing, so its reminders stay.
    func testARefusedEraseKeepsTheReminders_S68() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        let before = await remindersOn(app)
        dropbox.online = false

        guard case .refused = await app.eraser.eraseAll() else { return XCTFail("nothing may be deleted") }

        XCTAssertEqual(pendingReminders, before, "the reminders are as they were")
        XCTAssertTrue(exists(optInFile), "the opt-in is kept")
        XCTAssertTrue(app.reminders.optedIn)
    }

    /// An erase made here but not yet sent has landed on the phone: its reminders go too.
    func testAnEraseNotYetSentClearsTheReminders_S68() async throws {
        dropbox.put(try record(days: ["2026-10-01"]))
        let app = try app(connected: true)
        await app.sync.start()
        await remindersOn(app)
        let fake = dropbox!
        StubHTTP.handler = { $0.url.path.hasSuffix("/files/upload") ? .init(offline: true) : fake.answer($0) }

        guard case .notSent = await app.eraser.eraseAll() else { return XCTFail("the erase is made here but not sent") }

        XCTAssertEqual(pendingReminders, [])
        XCTAssertFalse(exists(optInFile))
        XCTAssertFalse(app.reminders.optedIn)
    }

    private var optInFile: URL { folder.appending(path: "reminders-opt-in") }
    private let seededReminder = ReminderScheduler.prefix + "2026-12-20"
    private var pendingReminders: [String] { center.pending.map(\.identifier).filter { $0.hasPrefix(ReminderScheduler.prefix) } }

    /// Reminders on: the opt-in schedules the record's own reminders, and one more of ours is
    /// added as pending. Returns every pending `reminder.` id, as the erase finds them.
    @discardableResult
    private func remindersOn(_ app: App, file: StaticString = #filePath, line: UInt = #line) async -> [String] {
        let optedIn = await app.reminders.optIn()
        XCTAssertTrue(optedIn, file: file, line: line)
        center.pending.append(UNNotificationRequest(identifier: seededReminder, content: UNMutableNotificationContent(), trigger: nil))
        let before = pendingReminders
        XCTAssertTrue(before.contains(seededReminder), "the seeded reminder is pending", file: file, line: line)
        XCTAssertTrue(exists(optInFile), "the opt-in is saved", file: file, line: line)
        return before
    }

    /// Apple Health connected and reminders on; the erase is held where Apple Health deletes.
    private func remindersClearBeforeTheHealthStep(_ app: App, file: StaticString = #filePath, line: UInt = #line) async throws {
        await app.health.connect()
        await remindersOn(app, file: file, line: line)
        var reached = false, released = false
        health.ownDeleteBegin = { [health] in
            health?.ownDeleteBegin = nil
            reached = true
            for _ in 0..<500 where !released { try? await Task.sleep(for: .milliseconds(10)) }
        }

        let erase = Task { await app.eraser.eraseAll() }
        for _ in 0..<300 where !reached { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(reached, "the Apple Health step is held", file: file, line: line)
        XCTAssertEqual(pendingReminders, [], "no reminder is pending while Apple Health deletes", file: file, line: line)
        XCTAssertFalse(exists(optInFile), "the opt-in has ended", file: file, line: line)
        released = true

        guard case .erased = await erase.value else { return XCTFail("the erase landed", file: file, line: line) }
        XCTAssertEqual(health.ownDeletes, 1, "the Apple Health step ran", file: file, line: line)
        XCTAssertEqual(pendingReminders, [], file: file, line: line)
    }

    // MARK: Words and export

    func testTheConfirmationSaysWhatGoesAndWhere() {
        XCTAssertTrue(EraseText.confirm(provider: nil, earlier: nil, appleHealth: true).contains("Apple Health"))
        let phone = EraseText.confirm(provider: nil, earlier: nil)
        XCTAssertTrue(phone.contains("chat history"))
        XCTAssertTrue(phone.contains("reminders"))
        XCTAssertFalse(phone.contains("Dropbox"))
        let cloud = EraseText.confirm(provider: .dropbox, earlier: .dropbox)
        XCTAssertTrue(cloud.contains("in Dropbox"))
        XCTAssertTrue(cloud.contains("It also erases your record in Dropbox, and the website's chat history there when the app can reach it."), cloud)
        XCTAssertEqual(cloud.components(separatedBy: "It also").count, 2, "one 'It also' sentence for the cloud (L3)")
        XCTAssertTrue(cloud.contains("questions sent from this app"), "the server claim is scoped to the app's chat (L3)")
        XCTAssertFalse(phone.contains("website"))
        XCTAssertTrue(cloud.contains("other devices"))
        let before = EraseText.confirm(provider: nil, earlier: .dropbox)
        XCTAssertTrue(before.contains("copy in Dropbox"))
        XCTAssertTrue(before.contains("connect Dropbox again"), "connecting again carries the erase there (R3), and the user is told")
    }

    func testTheResultNamesTheWebsitesChatInTheCloud() {
        XCTAssertTrue(EraseText.done(provider: .googleDrive, chatErased: true, cloudChat: .erased).contains("website chat history in Google Drive is deleted"))
        let unreachable = EraseText.done(provider: .googleDrive, chatErased: true, cloudChat: .unreachable)
        XCTAssertTrue(unreachable.contains("website conversations in Google Drive may not have been deleted"), unreachable)
        XCTAssertTrue(unreachable.contains("Try again"), unreachable)
        let unreadable = EraseText.done(provider: .googleDrive, chatErased: true, cloudChat: .unreadable)
        XCTAssertTrue(unreadable.contains("The website's chat history in Google Drive could not be read, so it is still there. Delete it on the website, or delete chat-history.json in Google Drive."), unreadable)
        XCTAssertFalse(unreadable.contains("Try again"), "a retry will not mend an unreadable file (M1)")
        XCTAssertTrue(EraseText.notSent(provider: .dropbox, refused: false, chatErased: true, cloudChat: .erased).contains("website chat history in Dropbox is deleted"))
        XCTAssertTrue(EraseText.notSent(provider: .dropbox, refused: false, chatErased: true, cloudChat: .unreachable).contains("website conversations in Dropbox may not have been deleted"))
        XCTAssertTrue(EraseText.notSent(provider: .dropbox, refused: false, chatErased: true, cloudChat: .unreadable).contains("could not be read"))
        XCTAssertFalse(EraseText.done(provider: nil, chatErased: true, cloudChat: nil).contains("website"))
        for text in [unreachable, unreadable, EraseText.confirm(provider: .dropbox, earlier: nil)] {
            XCTAssertFalse(text.contains("\u{2014}"), "no em dashes")
        }
    }

    /// US-10 AC4a: an erase that left an unreadable Drive copy in place says so.
    func testTheEngineWarningAfterACloudEraseIsShown() throws {
        let warning = "One copy of health-roadmap.json in Google Drive could not be read, so the erase left it untouched. You can delete it in Google Drive."
        let json = #"{"success":true,"erased":true,"chatErased":true,"cloudChatErased":true,"cloudChatProblem":null,"view":null,"warning":"\#(warning)"}"#
        let answer = try JSONDecoder().decode(HealthEngine.CloudErase.self, from: Data(json.utf8))
        XCTAssertEqual(answer.warning, warning)
        let text = EraseText.done(provider: .googleDrive, chatErased: true, cloudChat: answer.cloudChat, warning: answer.warning)
        XCTAssertTrue(text.hasSuffix(" " + warning), text)
        XCTAssertFalse(EraseText.done(provider: .googleDrive, chatErased: true, cloudChat: .erased, warning: nil).contains("untouched"))
    }

    /// L1: a refusal that comes after the chat step never says nothing was deleted
    /// when a chat file was tombstoned.
    func testARefusalAfterTheChatStepSaysWhatWasDeleted() {
        let cloudOnly = EraseText.failed("The write failed.", chatErased: false, cloudChatErased: true, provider: .dropbox)
        XCTAssertFalse(cloudOnly.contains("Nothing was deleted"), cloudOnly)
        XCTAssertTrue(cloudOnly.contains("Your record was not erased."), cloudOnly)
        XCTAssertTrue(cloudOnly.contains("website chat history in Dropbox was deleted"), cloudOnly)
        let phoneOnly = EraseText.failed("The write failed.", chatErased: true, cloudChatErased: false, provider: .dropbox)
        XCTAssertFalse(phoneOnly.contains("Nothing was deleted"), phoneOnly)
        XCTAssertTrue(phoneOnly.contains("Your chat history was deleted."), phoneOnly)
        XCTAssertFalse(phoneOnly.contains("website"), phoneOnly)
        XCTAssertTrue(EraseText.failed("The write failed.", chatErased: false, cloudChatErased: false, provider: .dropbox).hasPrefix("Nothing was deleted."))
    }

    func testTheExportIsTheRecordFileUnderTheWebsName() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        let export = RecordExport(json: app.store.recordJSON)
        XCTAssertEqual(RecordExport.fileName, "health-roadmap.json")
        guard #available(iOS 18.2, *) else { throw XCTSkip("exported(as:) needs iOS 18.2") }
        let data = try await export.exported(as: .json)
        XCTAssertEqual(String(decoding: data, as: UTF8.self), app.store.recordJSON)
    }

    /// US-25 AC21 (Codex R1): an import accepted while the phone erase waits on the
    /// engine lands after the erase, never under it: it is in the record afterwards.
    func testAnImportDuringAPhoneEraseLandsAfterIt() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        app.engine.queue.async { Thread.sleep(forTimeInterval: 0.3) } // the erase waits on the engine
        let erase = Task { await app.eraser.eraseAll() }
        try await Task.sleep(for: .milliseconds(50))
        let imported = await app.store.applyNow(.add(metric: "weight", value: 81, day: "2026-10-02"))
        guard case .erased = await erase.value else { return XCTFail("the erase did not finish") }
        XCTAssertEqual(imported, .saved())
        let onDisk = try object(String(contentsOf: phoneFile, encoding: .utf8))
        XCTAssertEqual(rows(onDisk), 1, "the import is in the erased record, not written over")
        XCTAssertEqual(epoch(onDisk), 1)
    }

    // MARK: The erase's words (US-25 AC16d, iOS survey S1)

    func testThePhaseTable_US25_AC16d() {
        let erased = DataEraser.Outcome.erased("Done.")
        let refused = DataEraser.Outcome.refused("No.")
        let removal = LocalRemoval(digest: Data([1, 2, 3]))
        let rows: [(DataEraser.Phase, DataEraser.Event, DataEraser.Phase)] = [
            (.idle, .started, .erasing),
            (.idle, .finished(erased), .idle),
            (.idle, .settingsClosed, .idle),
            (.idle, .seen, .idle),
            (.erasing, .started, .erasing),
            (.erasing, .finished(erased), .done(erased)),
            (.erasing, .settingsClosed, .erasingClosed),
            (.erasing, .seen, .erasing),
            // The sheet closed mid-erase: the words go to RootView (re-check R1).
            (.erasingClosed, .started, .erasingClosed),
            (.erasingClosed, .finished(erased), .held(erased)),
            (.erasingClosed, .finished(refused), .held(refused)),
            (.erasingClosed, .settingsClosed, .erasingClosed),
            (.erasingClosed, .seen, .erasingClosed),
            // Unseen erase words are never dropped by a second erase (adversary F4).
            (.done(erased), .started, .done(erased)),
            (.done(erased), .finished(refused), .done(erased)),
            (.done(erased), .settingsClosed, .held(erased)),
            (.done(erased), .seen, .idle),
            // A refusal changed nothing: the person may try again at once.
            (.done(refused), .started, .erasing),
            (.done(refused), .settingsClosed, .held(refused)),
            (.held(erased), .started, .held(erased)),
            (.held(erased), .settingsClosed, .held(erased)),
            (.held(erased), .seen, .idle),
            (.held(refused), .started, .erasing),
            // US-25 AC68: a phone-only file the app cannot interpret waits on its own question.
            (.erasing, .asks(removal), .confirmingLocal(removal)),
            (.erasingClosed, .asks(removal), .held(.refused(EraseText.unreadable))),
            (.idle, .asks(removal), .idle),
            (.done(erased), .asks(removal), .done(erased)),
            (.confirmingLocal(removal), .confirmed, .erasing),
            (.confirmingLocal(removal), .seen, .idle),
            (.confirmingLocal(removal), .settingsClosed, .idle),
            (.confirmingLocal(removal), .started, .confirmingLocal(removal)),
            (.confirmingLocal(removal), .finished(erased), .confirmingLocal(removal)),
            (.idle, .confirmed, .idle),
            (.erasing, .confirmed, .erasing),
            (.done(refused), .confirmed, .done(refused)),
        ]
        for (phase, event, next) in rows {
            XCTAssertEqual(DataEraser.transition(phase, event), next, "\(phase) + \(event)")
        }
    }

    /// The page that shows the words went away mid-erase: the words are still there to
    /// show, and the questions wait for them.
    func testAnEraseWhosePageWentAwayKeepsItsWordsUntilSeen_US25_AC16d() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        await app.eraser.eraseAll() // no page holds the answer
        guard case .erased(let words) = app.eraser.outcome else { return XCTFail("the words were lost") }
        XCTAssertFalse(words.isEmpty)
        XCTAssertTrue(app.eraser.holdsRemoteErases, "nothing covers words not yet seen")
        XCTAssertEqual(app.eraser.startsOver, 0, "the questions wait for the words")

        app.eraser.seen()
        XCTAssertNil(app.eraser.outcome)
        XCTAssertEqual(app.eraser.startsOver, 1, "seen, the questions start again")
        XCTAssertFalse(app.eraser.holdsRemoteErases, "RootView.recordChanged hears a later erase from another device")
    }

    /// F1: the Settings sheet closed with the words unseen. RootView shows them (`held`), and
    /// seeing them there restarts the questions, so nothing waits past the sheet closing.
    func testWordsLeftWhenSettingsClosesAreHeldForRootView_US25_AC16d() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        await app.eraser.eraseAll()
        XCTAssertNil(app.eraser.held, "the Delete page shows them while Settings is open")
        app.eraser.settingsClosed()
        guard case .erased = app.eraser.held else { return XCTFail("RootView shows the words once Settings closes") }
        app.eraser.seen()
        XCTAssertNil(app.eraser.held)
        XCTAssertEqual(app.eraser.startsOver, 1)
        XCTAssertFalse(app.eraser.holdsRemoteErases)

        app.eraser.settingsClosed() // a later close with nothing held shows nothing
        XCTAssertNil(app.eraser.held)
    }

    /// R1: the sheet closed while the erase still ran; its words show at RootView when it ends.
    func testAnEraseThatEndsAfterSettingsClosedIsHeldForRootView_US25_AC16d() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        app.engine.queue.async { Thread.sleep(forTimeInterval: 0.3) } // the erase waits on the engine
        let erase = Task { await app.eraser.eraseAll() }
        try await Task.sleep(for: .milliseconds(50))
        app.eraser.settingsClosed()
        XCTAssertTrue(app.eraser.erasing, "still erasing")
        guard case .erased = await erase.value else { return XCTFail("the erase was refused") }
        guard case .erased = app.eraser.held else { return XCTFail("RootView shows the words, the Delete page is gone") }
        app.eraser.seen()
        XCTAssertEqual(app.eraser.startsOver, 1)
    }

    func testARefusalLeftWhenSettingsClosesIsShownButRestartsNothing_US25_AC16d() async throws {
        try Data(newerRecord.utf8).write(to: phoneFile)
        let app = try app(connected: false)
        await app.eraser.eraseAll()
        app.eraser.settingsClosed()
        guard case .refused = app.eraser.held else { return XCTFail("the refusal's words are shown too") }
        app.eraser.seen()
        XCTAssertNil(app.eraser.held)
        XCTAssertEqual(app.eraser.startsOver, 0, "a refusal does not restart the questions")
    }

    /// F3: an erase from another device that lands while this phone's own erase runs waits;
    /// if the own erase is refused, the hold lifts as it ends, which is RootView's cue
    /// (`.onChange(of: eraser.holdLifts)`) to look at the record again.
    func testARefusedEraseLiftsTheHoldAsItEnds_US25_AC16d() async throws {
        try Data(newerRecord.utf8).write(to: phoneFile)
        let app = try app(connected: false)
        app.engine.queue.async { Thread.sleep(forTimeInterval: 0.3) } // the erase waits on the engine
        let erase = Task { await app.eraser.eraseAll() }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertTrue(app.eraser.holdsRemoteErases, "a remote erase waits while this one runs")
        XCTAssertEqual(app.eraser.holdLifts, 0)
        guard case .refused = await erase.value else { return XCTFail("a newer app's record refuses") }
        XCTAssertFalse(app.eraser.holdsRemoteErases, "the refusal changed nothing, so the remote erase is heard now")
        XCTAssertEqual(app.eraser.holdLifts, 1, "RootView's cue to look at the record again, as the erase ends")
        guard case .refused = app.eraser.outcome else { return XCTFail("its words wait to be seen") }
        app.eraser.seen()
        XCTAssertEqual(app.eraser.holdLifts, 1, "seeing a refusal's words lifts nothing more")
    }

    /// F3's other side: an erase that lands keeps the hold until its words are seen, then lifts it once.
    func testAnErasesHoldLiftsOnlyWhenItsWordsAreSeen_US25_AC16d() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        await app.eraser.eraseAll()
        XCTAssertEqual(app.eraser.holdLifts, 0, "the words come first")
        app.eraser.settingsClosed()
        XCTAssertEqual(app.eraser.holdLifts, 0, "held for RootView, still unseen")
        app.eraser.seen()
        XCTAssertEqual(app.eraser.holdLifts, 1)
    }

    /// F4: a second erase never drops the first one's unseen words.
    func testASecondEraseWaitsForTheFirstOnesWords_US25_AC16d() async throws {
        let app = try app(connected: false)
        await XCTAssertSaved(await app.store.apply(.add(metric: "weight", value: 80, day: "2026-10-01")))
        guard case .erased(let words) = await app.eraser.eraseAll() else { return XCTFail("the erase was refused") }
        guard case .refused = await app.eraser.eraseAll() else { return XCTFail("a second erase must wait for the words") }
        XCTAssertEqual(app.eraser.outcome, .erased(words), "the first erase's words are kept")
    }
}
