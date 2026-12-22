import XCTest
@testable import HealthRoadmap

/// US-81 on the iPhone, inside the app: the switch, the card and the saves, on the real engine, a faked HealthKit
/// (FakeLiveStore) and CloudSyncTests' Dropbox. The door's own rules: ios/engine/apple-health-days.test.ts.
@MainActor
final class AppleHealthDaysTests: XCTestCase {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    private var suite: String!
    private var health: FakeLiveStore!
    private let clock = Clock()

    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var time = Date(timeIntervalSince1970: 1_792_065_600) // 2026-10-15T12:00:00Z
        var now: Date { lock.withLock { time } }
        func advance(_ seconds: TimeInterval) { lock.withLock { time += seconds } }
    }

    private let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Health Days \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
        suite = "AppleHealthDaysTests-\(UUID().uuidString)"
        health = FakeLiveStore(due: false)
        health.fill(now: clock.now)
        let engine = try HealthEngine()
        let json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: .gmt) }
        dropbox.put(try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any])
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        try Data("account-a".utf8).write(to: folder.appending(path: "sync-account"))
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
        UserDefaults().removePersistentDomain(forName: suite)
    }

    private struct App {
        let store: RecordStore
        let sync: CloudSync
        let live: LiveHealth
        let days: AppleHealthDays
    }

    private var memory: HealthDaysMemory { HealthDaysMemory(defaults: UserDefaults(suiteName: suite)!) }

    private func app(device: String = "phone-a", history: String = "Apple Health") async throws -> App {
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: device)
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let files = folder.appending(path: history)
        try FileManager.default.createDirectory(at: files, withIntermediateDirectories: true)
        let live = LiveHealth(store: health, now: { [clock] in clock.now }, calendar: utc, kept: files.appending(path: "last-readings.json"))
        let days = AppleHealthDays(store: store, sync: sync, live: live, door: engine, memory: memory)
        await sync.start()
        XCTAssertNotNil(days.provider, "the cloud record is open")
        return App(store: store, sync: sync, live: live, days: days)
    }

    private func turnedOn() async throws -> App {
        let app = try await app()
        await app.days.turn(true)
        await app.days.agree()
        XCTAssertTrue(app.days.isOn)
        return app
    }

    private var file: [String: Any] {
        dropbox.health.flatMap { try? JSONSerialization.jsonObject(with: Data($0.text.utf8)) as? [String: Any] } ?? [:]
    }
    private var saved: [String: [String: Any]] { file["days"] as? [String: [String: Any]] ?? [:] }
    private var sharing: [String: Any] { file["sharing"] as? [String: Any] ?? [:] }
    private let today = "2026-10-15"

    // MARK: Off

    func testOffAsksTheCloudNothing_AC5() async throws {
        let app = try await app()
        await app.days.save()
        await app.sync.foreground()
        XCTAssertFalse(app.days.isOn)
        XCTAssertEqual(dropbox.healthRequests, 0)
        XCTAssertEqual(health.reads, 0)
    }

    func testTheCardAsksFirstAndNotNowChangesNothing_AC5() async throws {
        let app = try await app()
        await app.days.turn(true)
        XCTAssertEqual(app.days.phase, .asking(.save))
        XCTAssertFalse(app.days.isOn)
        XCTAssertNil(dropbox.health, "a look writes nothing")
        app.days.decline()
        await app.days.save()
        XCTAssertEqual(app.days.phase, .idle(nil))
        XCTAssertNil(dropbox.health)
        XCTAssertNil(memory.consent)
    }

    // MARK: Saving

    func testAYesSavesEveryDayOfTheFourMeasures_AC1_AC5() async throws {
        _ = try await turnedOn()
        XCTAssertEqual(sharing["writer"] as? String, "phone-a")
        XCTAssertEqual(saved.count, 14)
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9000)
        XCTAssertEqual(saved[today]?["restingHeartRate"] as? Int, 58)
        XCTAssertEqual(saved.values.compactMap { $0["vo2Max"] as? Double }, [41.2])
        let sleep = try XCTUnwrap(saved[today]?["sleep"] as? [String: Any])
        XCTAssertEqual(sleep["asleep"] as? Int, 420)
        XCTAssertEqual(sleep["core"] as? Int, 420)
        XCTAssertEqual(sleep["start"] as? String, "2026-10-14T23:00:00Z")
        XCTAssertNil(sleep["source"], "no source or device name")
    }

    func testAtMostOneSaveAnHour_AC4() async throws {
        let app = try await turnedOn()
        let rev = dropbox.health!.rev
        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 9500)])
        clock.advance(3599)
        await app.days.save()
        XCTAssertEqual(dropbox.health?.rev, rev)
        clock.advance(1)
        await app.days.save()
        XCTAssertEqual(dropbox.health?.rev, rev + 1)
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9500)
    }

    func testOnlyChangedDaysAreSent_AndNoneSendsNothing_AC4() async throws {
        let app = try await turnedOn()
        let requests = dropbox.healthRequests
        clock.advance(3600)
        await app.days.save()
        XCTAssertEqual(dropbox.healthRequests, requests, "nothing changed, so nothing is asked")

        let before = SavedDays(days: [.steps: ["2026-10-14": .number(10), "2026-10-15": .number(20)]])
        let read = HealthDaysRead(metric: .steps, days: ["2026-10-14": .number(10), "2026-10-15": .number(15)], sawDeletion: true, anchor: nil)
        let change = HealthDaysChange([read], since: before)
        XCTAssertEqual(change.days, ["2026-10-15": [.steps: .number(15)]], "a total that fell is a normal write")
        XCTAssertTrue(change.deleted.isEmpty)
    }

    func testAMeasureThatCouldNotBeReadIsLeftOutAndNeverDeleted_AC3() async throws {
        let app = try await turnedOn()
        health.failFrom = [.steps: 1]
        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 9500)])
        health.set(.restingHeartRate, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 61)])
        clock.advance(3600)
        await app.days.save()
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9000)
        XCTAssertEqual(saved["2026-10-14"]?["steps"] as? Int, 8000)
        XCTAssertEqual(saved[today]?["restingHeartRate"] as? Int, 61)

        health.failFrom = [:]
        clock.advance(3600)
        await app.days.save()
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9500)
        XCTAssertNil(saved["2026-10-14"]?["steps"], "the deletion it could not finish reading is sent once it can")
    }

    func testADayGoesOnlyWhenHealthReportsADeletionAndHoldsNoSample_AC3() {
        let before = SavedDays(days: [.steps: ["2026-10-14": .number(10), "2026-10-15": .number(20)]])
        func change(_ sawDeletion: Bool) -> HealthDaysChange {
            HealthDaysChange([HealthDaysRead(metric: .steps, days: ["2026-10-15": .number(20)], sawDeletion: sawDeletion, anchor: nil)], since: before)
        }
        XCTAssertTrue(change(false).isEmpty, "an absent day alone removes nothing")
        XCTAssertEqual(change(true).deleted, [.init(day: "2026-10-14", measure: .steps)])
        var kept = before
        kept.take([HealthDaysRead(metric: .steps, days: ["2026-10-15": .number(20)], sawDeletion: false, anchor: nil)])
        XCTAssertEqual(kept.days[.steps]?.count, 2, "still known, so a later deletion can name it")
    }

    func testADeletionInHealthReachesTheFile_AC3() async throws {
        let app = try await turnedOn()
        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 9000)])
        clock.advance(3600)
        await app.days.save()
        XCTAssertNil(saved["2026-10-14"]?["steps"])
        XCTAssertEqual(saved["2026-10-14"]?["restingHeartRate"] as? Int, 58)
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9000)
    }

    func testASaveThatFailsIsTriedAgainWithItsDeletion_AC3() async throws {
        let app = try await turnedOn()
        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 9000)])
        clock.advance(3600)
        dropbox.healthWorks = false
        await app.days.save()
        XCTAssertTrue(app.days.isOn)
        dropbox.healthWorks = true
        await app.days.save()
        XCTAssertNil(saved["2026-10-14"]?["steps"])
    }

    // MARK: Another phone, account or erase

    func testAnotherPhonesFileOffersTheTakeOver_AC2() async throws {
        let first = try await turnedOn()
        try FileManager.default.removeItem(at: folder.appending(path: "Apple Health"))
        memory.consent = nil
        let second = try await app(device: "phone-b", history: "Apple Health B")
        await second.days.turn(true)
        XCTAssertEqual(second.days.phase, .asking(.takeOver))
        await second.days.agree()
        XCTAssertTrue(second.days.isOn)
        XCTAssertEqual(sharing["writer"] as? String, "phone-b")
        XCTAssertEqual(sharing["from"] as? String, "2026-10-16")

        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 1)])
        clock.advance(3600)
        await first.days.save()
        XCTAssertFalse(first.days.isOn)
        XCTAssertEqual(first.days.phase, .idle(.otherPhone))
        XCTAssertEqual(saved[today]?["steps"] as? Int, 9000)
    }

    func testAnotherAccountOrEraseNeedsANewYes_AC5() async throws {
        let app = try await turnedOn()
        let yes = try XCTUnwrap(memory.consent)
        XCTAssertEqual(yes.account, "dropbox:account-a")
        for other in [HealthDaysMemory.Consent(account: "dropbox:account-b", erase: yes.erase), .init(account: yes.account, erase: "[1,null]")] {
            memory.consent = other
            let days = AppleHealthDays(store: app.store, sync: app.sync, live: app.live, door: app.store.engine, memory: memory)
            XCTAssertFalse(days.isOn)
            let requests = dropbox.healthRequests
            await days.save()
            XCTAssertEqual(dropbox.healthRequests, requests)
        }
    }

    func testDeleteAllMyDataEmptiesTheFileAndTurnsTheSwitchOff_AC6() async throws {
        let app = try await turnedOn()
        let answer = try await app.sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(answer?.success, true)
        XCTAssertNil(answer?.warning)
        await app.live.forget()
        XCTAssertTrue(saved.isEmpty)
        XCTAssertEqual(sharing["on"] as? Bool, false)
        XCTAssertFalse(app.days.isOn)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "Apple Health/saved-days.json").path(percentEncoded: false)))
        clock.advance(7200)
        await app.days.save()
        XCTAssertTrue(saved.isEmpty)
    }

    // MARK: Turning off

    func testTurningOffEmptiesTheFile_AndAFailureStaysOnAndSaysSo_AC7() async throws {
        let app = try await turnedOn()
        dropbox.healthWorks = false
        await app.days.turn(false)
        XCTAssertTrue(app.days.isOn)
        XCTAssertEqual(app.days.phase, .idle(.notTurnedOff))
        dropbox.healthWorks = true
        XCTAssertFalse(saved.isEmpty)
        await app.days.turn(false)
        XCTAssertFalse(app.days.isOn)
        XCTAssertEqual(app.days.phase, .idle(nil))
        XCTAssertTrue(saved.isEmpty)
        XCTAssertEqual(sharing["on"] as? Bool, false)
        XCTAssertNil(memory.consent)
    }

    // MARK: Pure parts

    func testThePhasesTable() {
        typealias Phase = AppleHealthDays.Phase
        typealias Event = AppleHealthDays.Event
        let phases: [Phase] = [.idle(nil), .checking, .asking(.save), .asking(.takeOver), .agreeing(.save), .turningOff]
        let table: [(Event, [Phase?])] = [
            (.switchedOn, [.checking, nil, nil, nil, nil, nil]),
            (.switchedOff, [.turningOff, nil, nil, nil, nil, nil]),
            (.answered(.off), [nil, .asking(.save), nil, nil, .asking(.save), .idle(nil)]),
            (.answered(.mine), [nil, .asking(.save), nil, nil, .idle(nil), .idle(.notTurnedOff)]),
            (.answered(.other), [nil, .asking(.takeOver), nil, nil, .asking(.takeOver), .idle(.otherPhone)]),
            (.answered(.recordChanged), [nil, .idle(.notRead), nil, nil, .idle(.notTurnedOn), .idle(.notTurnedOff)]),
            (.failed, [nil, .idle(.notRead), nil, nil, .idle(.notTurnedOn), .idle(.notTurnedOff)]),
            (.agreed, [nil, nil, .agreeing(.save), .agreeing(.takeOver), nil, nil]),
            (.declined, [nil, nil, .idle(nil), .idle(nil), nil, nil]),
            (.otherPhoneTook, [.idle(.otherPhone), nil, nil, nil, nil, nil]),
        ]
        for (event, next) in table {
            for (phase, expected) in zip(phases, next) {
                XCTAssertEqual(AppleHealthDays.transition(phase, event), expected ?? phase, "\(phase) \(event)")
            }
        }
    }

    func testADayKeyIsTheLocalGregorianDay_AC1() {
        let zone = TimeZone(identifier: "Pacific/Auckland")!
        XCTAssertEqual(HealthDays.key(Date(timeIntervalSince1970: 1_792_065_600), zone: zone), "2026-10-16")
        let night = SleepNight(day: .now, segments: [SleepSegment(stage: .inBed, start: clock.now, end: clock.now + 5400, source: "watch")], asleep: 0, inBed: 5400, stages: [:])
        let sleep = HealthDaySleep(night, zone: zone)
        XCTAssertEqual(sleep.start, "2026-10-16T01:00:00+13:00")
        XCTAssertEqual([sleep.asleep, sleep.inBed], [0, 90])
        XCTAssertNil(sleep.core)
    }
}
