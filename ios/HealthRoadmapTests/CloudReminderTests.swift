import XCTest
@testable import HealthRoadmap

/// US-25 AC12b, AC16j. Only a higher erase epoch ends consent on a newer schema.
@MainActor
final class CloudReminderTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private let cloud = CloudSyncTests.FakeDropbox()
    private let center = FakeNotificationCenter()

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("dropbox".utf8).write(to: SyncFiles(folder: folder).provider)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        let fake = cloud
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
    }

    private func scheduler() -> ReminderScheduler {
        ReminderScheduler(center: center, folder: folder, erasures: { 0 }) { _ in
            PhoneReminders(eraseEpoch: 2, upcoming: [], notifications: [
                .init(id: "reminder.2027-01-15", fireDay: "2027-01-15", categories: [])
            ])
        }
    }

    private func connection(_ reminders: ReminderScheduler) throws -> CloudSync {
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        return CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()), reminders: reminders)
    }

    private func newer(_ epoch: Int) throws -> [String: Any] {
        var file = try record(days: [], device: "web")
        var meta = try XCTUnwrap(file["meta"] as? [String: Any])
        meta["eraseEpoch"] = epoch
        file["meta"] = meta
        file["schemaVersion"] = 999
        return file
    }

    func testOpenEndsConsentAndRemovesBothFiles() async throws {
        let reminders = scheduler()
        _ = await reminders.optIn()
        XCTAssertEqual(center.pending.count, 1)
        let seen = folder.appending(path: "reminders-first-seen")
        try Data("{}".utf8).write(to: seen)
        let sync = try connection(reminders)
        cloud.put(try newer(3))
        await sync.start()
        await reminders.refresh()
        XCTAssertFalse(reminders.optedIn)
        XCTAssertTrue(center.pending.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: seen.path))
        XCTAssertFalse(scheduler().optedIn)
    }

    /// A newer record whose erase count does not read: no evidence either way.
    private func newerUnknown() throws -> [String: Any] {
        var file = try newer(2)
        var meta = try XCTUnwrap(file["meta"] as? [String: Any])
        meta["eraseEpoch"] = "two"
        file["meta"] = meta
        return file
    }

    func testOnlyAnUnknownCountPausesAcrossRelaunchUntilACompatibleOpen() async throws {
        let reminders = scheduler()
        _ = await reminders.optIn()
        let sync = try connection(reminders)
        var compatible = try newer(2)
        compatible["schemaVersion"] = 1
        cloud.put(compatible)
        await sync.start()
        // The opt-in's own count, read from the newer record: an erase is ruled out, reminders stay on.
        cloud.put(try newer(2))
        await sync.syncNow()
        await reminders.refresh()
        XCTAssertTrue(reminders.optedIn)
        XCTAssertEqual(center.pending.count, 1)
        cloud.put(try newerUnknown())
        await sync.syncNow()
        await reminders.refresh()
        XCTAssertTrue(reminders.optedIn)
        XCTAssertTrue(center.pending.isEmpty)
        let next = scheduler()
        let reopened = try connection(next)
        cloud.online = false
        await reopened.start()
        await next.refresh()
        XCTAssertTrue(next.optedIn)
        XCTAssertTrue(center.pending.isEmpty)
        cloud.online = true
        cloud.put(compatible)
        await reopened.foreground()
        await next.refresh()
        XCTAssertEqual(center.pending.count, 1)
    }

    func testPermissionGrantedDuringAPauseKeepsRemindersOff() async {
        let reminders = scheduler()
        center.holdsAnswers = true
        let ask = Task { await reminders.optIn() }
        let deadline = Date.now.addingTimeInterval(3)
        while center.held.isEmpty && Date.now < deadline { await Task.yield() }
        XCTAssertEqual(center.held.count, 1)
        reminders.cloudRead(.incompatible(epoch: nil))
        center.holdsAnswers = false
        center.releaseAll()
        _ = await ask.value
        reminders.cloudRead(.compatible)
        await reminders.refresh()
        XCTAssertFalse(reminders.optedIn)
        XCTAssertTrue(center.pending.isEmpty)
    }

    func testOnlyTheShownSessionCanPauseAndResumeDelivery() async throws {
        let reminders = scheduler()
        _ = await reminders.optIn()
        let sync = try connection(reminders)
        cloud.put(try record(days: [], device: "web"))
        await sync.start()
        let session = try XCTUnwrap(sync.connection.shownSession)
        let failure = HealthEngine.CloudNews("failed", #"{"kind":"too-new","eraseEpoch":3}"#, order: 1)
        sync.notify(failure, session: session + 1)
        await reminders.refresh()
        XCTAssertEqual(center.pending.count, 1)
        sync.notify(.init("failed", #"{"kind":"too-new"}"#, order: 2), session: session)
        sync.notify(.synced, session: session)
        sync.notify(.syncedRead, session: session + 1)
        await reminders.refresh()
        XCTAssertTrue(reminders.optedIn)
        XCTAssertTrue(center.pending.isEmpty)
        sync.notify(.syncedRead, session: session)
        await reminders.refresh()
        XCTAssertEqual(center.pending.count, 1)
    }

    func testALeftoverPauseWithNoCloudStartsOnAndGoes() async throws {
        let paused = SyncFiles(folder: folder).remindersPaused
        for provider in [nil, "", "not-a-cloud"] {
            let files = SyncFiles(folder: folder)
            if let provider { try Data(provider.utf8).write(to: files.provider) } else { files.remove(files.provider) }
            try Data("2".utf8).write(to: folder.appending(path: "reminders-opt-in"))
            try Data().write(to: paused)
            center.status = .allowed // iOS allowed notifications earlier: the saved opt-in is what is under test
            let reminders = scheduler()
            XCTAssertFalse(files.exists(paused), "\(provider ?? "no file"): gone at launch")
            await reminders.refresh()
            XCTAssertTrue(reminders.optedIn)
            XCTAssertEqual(center.pending.count, 1, provider ?? "no file")
        }
        // CloudSync's launch cleanup drops it too, with no scheduler to save.
        try Data().write(to: paused)
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        _ = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        XCTAssertFalse(SyncFiles(folder: folder).exists(paused))
    }

    /// US-25 AC16j. Each optional field of the failed news reads alone: a wrong type drops it, never the kind.
    func testFailureNewsReadsEachOptionalFieldAlone() {
        let rows: [(json: String, kind: SyncProblem.Kind, epoch: Int?, phase: String?)] = [
            (#"{"kind":"too-new","eraseEpoch":3,"phase":"open"}"#, .tooNew, 3, "open"),
            (#"{"kind":"too-new","eraseEpoch":"3","phase":"open"}"#, .tooNew, nil, "open"),
            (#"{"kind":"too-new","eraseEpoch":3.5,"phase":7}"#, .tooNew, nil, nil),
            (#"{"kind":"too-new","eraseEpoch":true,"phase":null}"#, .tooNew, nil, nil),
            (#"{"kind":"sign-in","detail":"x"}"#, .signIn, nil, nil),
            (#"{"kind":5,"eraseEpoch":3}"#, .unreachable, 3, nil),
            ("not json", .unreachable, nil, nil),
        ]
        for row in rows {
            let problem = SyncProblem(json: row.json)
            XCTAssertEqual(problem.kind, row.kind, row.json)
            XCTAssertEqual(problem.eraseEpoch, row.epoch, row.json)
            XCTAssertEqual(problem.phase, row.phase, row.json)
        }
    }

    func testOnlyTheRefusalSuppliesTheHeader_US25_AC76() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + #"""

        HealthEngine.remindersJson = () => ({ ok: false, kind: "refused", reason: "record-too-new", message: "",
            reminderHeader: { schemaVersion: 999, eraseEpoch: 3 } });
        """#
        let engine = try HealthEngine(source: source, sourceURL: nil, session: StubHTTP.session())
        do {
            _ = try await engine.reminders(recordJSON: "{}", now: .now, deviceId: "test")
            XCTFail("Expected a refusal")
        } catch let header as ReminderHeader {
            XCTAssertEqual(header, ReminderHeader(schemaVersion: 999, eraseEpoch: 3))
        }
    }

    func testPhoneReadUsesOnlyTheNewerRecordsBoundedEpoch() async throws {
        let engine = try HealthEngine()
        for (epoch, kept) in [(1, true), (2, true), (3, false), (1_000_000_000_001, true)] {
            try Data("2".utf8).write(to: folder.appending(path: "reminders-opt-in"))
            let json = String(decoding: try JSONSerialization.data(withJSONObject: newer(epoch)), as: UTF8.self)
            let reminders = ReminderScheduler(center: center, folder: folder, erasures: { 0 }) { _ in
                try await engine.reminders(recordJSON: json, now: .now, deviceId: "test")
            }
            await reminders.refresh()
            XCTAssertEqual(reminders.optedIn, kept)
            XCTAssertTrue(center.pending.isEmpty)
        }
    }
}
