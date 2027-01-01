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

    private static func calendar(_ zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }

    /// `door`: JavaScript that stands in for the engine's days door, or nil for its own.
    private func app(device: String = "phone-a", history: String = "Apple Health", zone: String = "GMT", door: String? = nil) async throws -> App {
        let engine: HealthEngine
        if let door {
            let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
            let source = try String(contentsOf: url, encoding: .utf8) + "\nHealthEngine = Object.assign({}, HealthEngine, { appleHealthDaysJson: \(door) });\n"
            engine = try HealthEngine(source: source, sourceURL: url, session: StubHTTP.session())
        } else {
            engine = try HealthEngine(session: StubHTTP.session())
        }
        let store = try RecordStore(folder: folder, engine: engine, deviceId: device)
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()), healthDays: memory)
        let files = folder.appending(path: history)
        try FileManager.default.createDirectory(at: files, withIntermediateDirectories: true)
        let live = LiveHealth(store: health, now: { [clock] in clock.now }, calendar: Self.calendar(zone), kept: files.appending(path: "last-readings.json"))
        let days = AppleHealthDays(store: store, sync: sync, live: live, door: engine, memory: memory)
        await sync.start()
        XCTAssertNotNil(days.provider, "the cloud record is open")
        return App(store: store, sync: sync, live: live, days: days)
    }

    private func turnedOn(zone: String = "GMT") async throws -> App {
        let app = try await app(zone: zone)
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

    func testRetiredPartsReadAndSaveNoDaysAndKeepTheAnswer_US25_AC90() async throws {
        let app = try await turnedOn()
        let gate = app.store.engine.gate
        gate.freeze()
        let drained = await gate.drained(by: .now + .seconds(5))
        XCTAssertTrue(drained)
        let retired = await app.store.engine.retire()
        XCTAssertTrue(retired)
        let (rev, reads, phase) = (dropbox.health?.rev, health.reads, app.days.phase)
        health.set(.steps, days: [LivePoint(start: utc.startOfDay(for: clock.now), value: 9500)])
        clock.advance(3600)
        await app.days.save()
        await app.days.turn(false)
        XCTAssertEqual(health.reads, reads)
        XCTAssertEqual(app.days.phase, phase)
        XCTAssertEqual(dropbox.health?.rev, rev)
        XCTAssertNotNil(memory.consent, "the yes stays for the parts that follow")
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

    /// A held erase: the record's save fails, so the erase is made here and not sent.
    private func heldErase() async throws -> App {
        let app = try await turnedOn()
        dropbox.uploadsWork = false
        let answer = try await app.sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(answer?.success, false)
        XCTAssertEqual(answer?.erased, true)
        await app.live.forget()
        await app.sync.payHealthDaysErase()
        XCTAssertFalse(saved.isEmpty, "the record's erase has not landed")
        return app
    }

    func testAHeldEraseEmptiesTheFileOnceItLands_AC6() async throws {
        let app = try await heldErase()
        dropbox.uploadsWork = true
        dropbox.healthWorks = false
        await app.sync.syncNow()
        await app.sync.payHealthDaysErase()
        XCTAssertFalse(saved.isEmpty)
        dropbox.healthWorks = true
        await app.sync.payHealthDaysErase()
        XCTAssertTrue(saved.isEmpty, "a failed attempt is made again")
        XCTAssertEqual(sharing["on"] as? Bool, false)

        let requests = dropbox.healthRequests
        await app.sync.payHealthDaysErase()
        XCTAssertEqual(dropbox.healthRequests, requests, "nothing is owed any more")
    }

    func testAHeldEraseEmptiesTheFileAfterARelaunch_AC6() async throws {
        _ = try await heldErase()
        dropbox.uploadsWork = true
        let next = try await app()
        await next.sync.syncNow()
        await next.sync.payHealthDaysErase()
        XCTAssertTrue(saved.isEmpty)
    }

    func testAHeldEraseOnASecondPhoneEmptiesTheFileOnceItLands_AC6() async throws {
        _ = try await turnedOn()
        memory.consent = nil
        memory.zones = nil
        let second = try await app(device: "phone-b", history: "Apple Health B")
        dropbox.uploadsWork = false
        let answer = try await second.sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(answer?.success, false)
        XCTAssertFalse(saved.isEmpty)
        dropbox.uploadsWork = true
        await second.sync.syncNow()
        await second.sync.payHealthDaysErase()
        XCTAssertTrue(saved.isEmpty)
    }

    func testAnEraseTheDoorDidNotAnswerIsNeverClean_AC6() async throws {
        dropbox.healthWorks = false
        let words = try await app().sync.erase(chatHistory: nil) { _ in true }?.warning
        XCTAssertNotNil(words)
        for door in ["() => { throw new Error('test') }", "undefined"] {
            let answer = try await app(door: door).sync.erase(chatHistory: nil) { _ in true }
            XCTAssertEqual(answer?.success, true)
            XCTAssertEqual(answer?.warning, words, door)
        }
    }

    // MARK: Travel

    private func at(_ text: String) -> Date { try! Date(text, strategy: .iso8601) }

    func testADaysZoneIsTheOneThePhoneWasInAndNeverMovesLater_AC1_AC3() async throws {
        health.set(.restingHeartRate)
        health.set(.vo2Max)
        let first = LivePoint(start: at("2026-10-13T20:00:00Z"), value: 1000) // 14 Oct, Auckland
        let second = LivePoint(start: at("2026-10-14T20:00:00Z"), value: 2000) // 15 Oct
        let night = SleepSegment(stage: .core, start: at("2026-10-14T10:00:00Z"), end: at("2026-10-14T14:00:00Z"), source: "watch")
        health.set(.steps, days: [first, second])
        health.set(.sleep, segments: [night])
        _ = try await turnedOn(zone: "Pacific/Auckland")
        XCTAssertEqual(saved.mapValues { $0["steps"] as? Int }, ["2026-10-14": 1000, "2026-10-15": 2000])
        let slept = try XCTUnwrap(saved["2026-10-15"]?["sleep"] as? NSDictionary)
        XCTAssertEqual(slept["start"] as? String, "2026-10-14T23:00:00+13:00")

        clock.advance(86_400) // 2026-10-16T12:00:00Z: the app opens in London
        await (try await app(zone: "Europe/London")).days.save()
        clock.advance(21_600)
        let third = LivePoint(start: at("2026-10-15T20:00:00Z"), value: 3000) // 16 Oct, Auckland
        let fourth = LivePoint(start: at("2026-10-16T15:00:00Z"), value: 500) // 16 Oct, London
        health.set(.steps, days: [first, second, third, fourth])
        health.set(.sleep, segments: [night,
                                      SleepSegment(stage: .core, start: at("2026-10-16T09:00:00Z"), end: at("2026-10-16T11:00:00Z"), source: "watch"),
                                      SleepSegment(stage: .deep, start: at("2026-10-16T12:30:00Z"), end: at("2026-10-16T14:30:00Z"), source: "watch")])
        await (try await app(zone: "Europe/London")).days.save()
        let abroad = saved.mapValues { ($0["steps"] as? Int, $0["sleep"] as? NSDictionary) }
        XCTAssertEqual(abroad.compactMapValues(\.0), ["2026-10-14": 1000, "2026-10-15": 2000, "2026-10-16": 3500])
        XCTAssertEqual(abroad["2026-10-15"]?.1, slept)
        XCTAssertEqual(abroad["2026-10-17"]?.1?["core"] as? Int, 120, "slept in Auckland's evening of the 16th")
        XCTAssertEqual(abroad["2026-10-16"]?.1?["deep"] as? Int, 120, "slept on London's 16th")
        XCTAssertEqual(abroad.compactMapValues { $0.1?["asleep"] as? Int }.values.reduce(0, +), 480, "each minute once")

        clock.advance(172_800)
        health.set(.steps, days: [second, third, fourth])
        await (try await app(zone: "Pacific/Auckland")).days.save()
        XCTAssertNil(saved["2026-10-14"]?["steps"], "a day deleted after travel goes")
        XCTAssertEqual(saved.compactMapValues { $0["steps"] as? Int }, ["2026-10-15": 2000, "2026-10-16": 3500])
        XCTAssertEqual(saved.compactMapValues { $0["sleep"] as? NSDictionary }, abroad.compactMapValues(\.1))
    }

    func testAZoneIsCutWhereEitherClockChanges_AC1() {
        let (auckland, london, phoenix) = (TimeZone(identifier: "Pacific/Auckland")!, TimeZone(identifier: "Europe/London")!, TimeZone(identifier: "America/Phoenix")!)
        let (from, to) = (at("2026-01-10T00:00:00Z"), at("2027-01-10T00:00:00Z"))
        let changes = ["2026-03-29T01:00:00Z", "2026-04-04T14:00:00Z", "2026-09-26T14:00:00Z", "2026-10-25T01:00:00Z"].map(at)
        let table: [(zone: TimeZone, phone: TimeZone, cuts: [Date])] = [
            (auckland, london, changes),
            (auckland, phoenix, [changes[1], changes[2]]),
            (phoenix, london, [changes[0], changes[3]]),
            (phoenix, TimeZone(identifier: "Asia/Tokyo")!, []),
            (auckland, auckland, []),
        ]
        for row in table {
            let pieces = HealthZones.cut(from: from, to: to, zone: row.zone, phone: row.phone)
            XCTAssertEqual(pieces.map(\.from), [from] + row.cuts)
            XCTAssertEqual(pieces.map(\.to), row.cuts + [to])
            for piece in pieces {
                let calendar = Self.calendar(row.zone.identifier)
                XCTAssertEqual(calendar.startOfDay(for: piece.anchor), piece.anchor, "its own midnight")
                XCTAssertTrue(row.cuts.isEmpty || (piece.from...piece.to).contains(piece.anchor), "on this side of the change")
            }
        }
        XCTAssertTrue(HealthZones.cut(from: to, to: from, zone: auckland, phone: london).isEmpty)
    }

    func testEveryDayOfAYearKeepsItsStepsReadFromAnotherZone_AC1() async throws {
        let auckland = Self.calendar("Pacific/Auckland")
        let first = at("2026-01-09T11:00:00Z") // midnight, 10 Jan, Auckland
        let midnights = (0..<365).map { auckland.date(byAdding: .day, value: $0, to: first)! }
        // The first and last half hours of each day: a boundary an hour out moves one of them.
        health.set(.steps, days: midnights.flatMap { day in
            [LivePoint(start: day.addingTimeInterval(1800), value: 1),
             LivePoint(start: auckland.date(byAdding: .day, value: 1, to: day)!.addingTimeInterval(-1800), value: 10)]
        })
        let zones = HealthZones(auckland.timeZone, at: first)
        for step in [nil, Self.calendar("Europe/London")] {
            health.dayStep = step
            let reads = try await HealthDays.read(health, LiveHistory(folder: nil), since: SavedDays(), now: at("2027-01-20T00:00:00Z"), zones: zones, phone: TimeZone(identifier: "Europe/London")!)
            let steps = try XCTUnwrap(reads.first { $0.metric == .steps }).days
            XCTAssertEqual(steps.count, 365)
            XCTAssertEqual(steps.filter { $0.value != .number(11) }.keys.sorted(), [])
        }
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

    func testTheSwitchShowsWheneverSavingIsOn_AC7() {
        XCTAssertTrue(AppleHealthSection.showsDays(connected: false, isOn: true))
        XCTAssertTrue(AppleHealthSection.showsDays(connected: true, isOn: false))
        XCTAssertFalse(AppleHealthSection.showsDays(connected: false, isOn: false))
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
        let sleep = HealthDaySleep(night, zones: HealthZones(zone, at: clock.now))
        XCTAssertEqual(sleep.start, "2026-10-16T01:00:00+13:00")
        XCTAssertEqual([sleep.asleep, sleep.inBed], [0, 90])
        XCTAssertNil(sleep.core)
    }
}
