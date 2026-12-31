import XCTest
@testable import HealthRoadmap

// After a failed phone read, chat, Apple Health, reminders and lab review must read nothing
// until a read succeeds, never the cloud record the screen showed before.
@MainActor
final class UnreadableRecordTests: XCTestCase {
    private var folder: URL!
    // Keep the opt-in apart so deleting the record's folder cannot remove it.
    private var remindersFolder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Unreadable \(UUID().uuidString)")
        remindersFolder = FileManager.default.temporaryDirectory.appending(path: "Unreadable reminders \(UUID().uuidString)")
        for each in [folder!, remindersFolder!] { try FileManager.default.createDirectory(at: each, withIntermediateDirectories: true) }
        suite = "UnreadableRecordTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        for each in [folder!, remindersFolder!] { try? FileManager.default.removeItem(at: each) }
        defaults.removePersistentDomain(forName: suite)
        UnitChoices().save()
    }

    private var phoneFile: URL { RecordStore.file(in: folder) }

    // The cloud record has the same eraseEpoch as the phone's record.
    private func cloudRecord(from phone: String, engine: HealthEngine) throws -> String {
        try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: "2026-10-02"), to: phone, now: .now, deviceId: "web") }.record)
    }

    private func onTheCloudThenUnreadable(_ engine: HealthEngine) async throws -> RecordStore {
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let cloud = try cloudRecord(from: store.recordJSON, engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        XCTAssertEqual(store.recordJSON, cloud, "the cloud record is shown")
        try FileManager.default.removeItem(at: folder)
        return store
    }

    func testAFailedReadAfterTheCloudKeepsNoCloudText_US25_AC11p() async throws {
        let engine = try HealthEngine()
        let store = try await onTheCloudThenUnreadable(engine)
        await store.showPhone().value
        let problem = try XCTUnwrap(store.problem, "the read failed")
        XCTAssertNil(store.myData)
        XCTAssertNil(store.screen.erase, "the phone's source, not the cloud's")
        XCTAssertEqual(store.recordJSON, "", "no record text: the cloud's is gone")
        let result = await store.apply(.add(metric: "weight", value: 82, day: "2026-10-07"))
        XCTAssertEqual(result, .refused(message: problem.words, existingId: nil))
        XCTAssertFalse(FileManager.default.fileExists(atPath: phoneFile.path(percentEncoded: false)), "the phone's file is not written")
    }

    func testAFailedReReadOfThePhoneKeepsNoText_US25_AC11p() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        XCTAssertEqual(store.source, .phone(link: nil))
        XCTAssertNotEqual(store.recordJSON, "")
        try FileManager.default.removeItem(at: folder)
        await store.showPhone().value
        XCTAssertNotNil(store.problem)
        XCTAssertNil(store.myData)
        XCTAssertEqual(store.recordJSON, "")
    }

    func testAnUploadOnAnUnreadableRecordGivesTheProblemsWords_US25_AC11p() async throws {
        let engine = try HealthEngine()
        let store = try await onTheCloudThenUnreadable(engine)
        await store.showPhone().value
        let problem = try XCTUnwrap(store.problem)
        var drive = try UploadPageTests.Drive()
        drive.pick(["lab"])
        drive.read("lab", UploadPageTests.lab(values: UploadPageTests.ldl))
        drive.step(UploadAction.saveEvent(promised: try drive.page().reviewed))
        let result = await store.saveUpload(state: drive.state, originals: [:], read: { _ in nil }, as: store.screen)
        XCTAssertEqual(result, .failure(LabRefusal(message: problem.words)))
        XCTAssertFalse(FileManager.default.fileExists(atPath: phoneFile.path(percentEncoded: false)))
    }

    func testAFailedReadAfterTheCloudWritesNothingToAppleHealth_US25_AC11p() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let health = FakeHealthStore()
        let memory = HealthSyncMemory(defaults: defaults)
        // Connected but not started: a started sync may write the cloud's weight while the cloud is shown, which is right.
        memory.connected = true
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        let cloud = try cloudRecord(from: store.recordJSON, engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        try FileManager.default.removeItem(at: folder)
        await store.showPhone().value
        XCTAssertNotNil(store.problem)
        await sync.refresh()
        XCTAssertTrue(health.saved.isEmpty, "the cloud record's weight is not written: \(health.saved.map(\.values))")
    }

    func testRemindersStayAfterAFailedReadAndAreReplacedOnAGoodOne_US25_AC91() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let center = FakeNotificationCenter()
        let reminders = ReminderScheduler(center: center, folder: remindersFolder, erasures: { store.erasures }) { firstSeen in
            try await engine.reminders(recordJSON: store.recordJSON, now: .now, deviceId: store.deviceId, firstSeen: firstSeen)
        }
        let cloud = try cloudRecord(from: store.recordJSON, engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        let on = await reminders.optIn()
        XCTAssertTrue(on)
        let scheduled = center.pending.map(\.identifier)
        XCTAssertFalse(scheduled.isEmpty, "the cloud record's reminders are scheduled")

        try FileManager.default.removeItem(at: folder)
        await store.showPhone().value
        XCTAssertNotNil(store.problem)
        await reminders.refresh()
        XCTAssertEqual(center.pending.map(\.identifier), scheduled, "a failed read removes nothing")
        XCTAssertTrue(reminders.optedIn, "the opt-in is kept")
        XCTAssertTrue(FileManager.default.fileExists(atPath: remindersFolder.appending(path: "reminders-opt-in").path(percentEncoded: false)))

        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        await store.showPhone().value
        XCTAssertNil(store.problem)
        await reminders.refresh()
        XCTAssertFalse(center.pending.isEmpty)
        XCTAssertTrue(reminders.optedIn)
    }

    // If building chat context throws, ChatView must stop before ChatClient.body and ask.
    // This test checks the throw and the failure words only.
    func testTheChatHasNoContextToSendAfterAFailedRead_US25_AC11p() async throws {
        let engine = try HealthEngine()
        let store = try await onTheCloudThenUnreadable(engine)
        await store.showPhone().value
        XCTAssertNotNil(store.problem)
        do {
            let context = try await engine.chatContext(recordJSON: store.recordJSON, now: .now, deviceId: store.deviceId)
            XCTFail("a context was built from the record text left behind (\(context.utf8.count) bytes)")
        } catch {
            XCTAssertEqual(ChatTranscript.words(for: error), "Something went wrong, so this question has no answer. Please try again.")
        }
    }
}
