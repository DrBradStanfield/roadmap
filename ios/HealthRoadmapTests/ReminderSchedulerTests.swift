import UserNotifications
import XCTest
@testable import HealthRoadmap

@MainActor
final class ReminderSchedulerTests: XCTestCase {
    private var center: FakeNotificationCenter!
    private var folder: URL!
    private var engineOutput: PhoneReminders!
    private var engineFails = false
    // First-seen days passed to the engine, one entry per read.
    private var sentFirstSeen: [[String: String]] = []
    private var holdsReads = false
    private var heldReads: [CheckedContinuation<Void, Never>] = []
    // The local erase count resets on launch. A remote erase moves only the epoch here.
    private var erasureCount = 0

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    override func setUp() async throws {
        center = FakeNotificationCenter()
        folder = FileManager.default.temporaryDirectory.appending(path: "Reminders \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        engineOutput = reminders(epoch: 0, days: ["2027-01-15", "2027-03-01"])
        engineFails = false
        sentFirstSeen = []
        holdsReads = false
        heldReads = []
        erasureCount = 0
    }

    private func scheduler() -> ReminderScheduler {
        ReminderScheduler(center: center, folder: folder, erasures: { [unowned self] in erasureCount }) { [unowned self] firstSeen in
            sentFirstSeen.append(firstSeen)
            // Capture the result before waiting so a read can span a record switch.
            let fails = engineFails, output = engineOutput
            if holdsReads { await withCheckedContinuation { heldReads.append($0) } }
            if fails { throw HealthEngine.EngineError.callFailed("unreadable") }
            return output!
        }
    }

    private func reminders(epoch: Int, days: [String]) -> PhoneReminders {
        PhoneReminders(
            eraseEpoch: epoch,
            upcoming: [.init(category: "blood_test_lipids", group: "blood_test", label: "Lipid panel blood test", dueAt: days.first ?? "2027-01-15", overdue: false, dueText: "Jan 2027")],
            notifications: days.map { .init(id: "reminder.\($0)", fireDay: $0, categories: ["blood_test_lipids"], hour: 9) }
        )
    }

    func testNothingIsScheduledBeforeTheUserOptsIn() async {
        let scheduler = scheduler()
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertEqual(center.pending.map(\.identifier), [])
        XCTAssertEqual(scheduler.reminders?.upcoming.count, 1, "the list shows even with reminders off")
    }

    func testOptingInAsksPermissionThenSchedulesTheEnginesDaysWithStableIds() async {
        let scheduler = scheduler()
        let on = await scheduler.optIn()
        XCTAssertTrue(on)
        XCTAssertEqual(center.permissionAsks, 1)
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-01-15", "reminder.2027-03-01"])
        await scheduler.refresh()
        XCTAssertEqual(center.pending.count, 2)
    }

    func testARefusedPermissionLeavesRemindersOff() async {
        center.grants = false
        let scheduler = scheduler()
        let on = await scheduler.optIn()
        XCTAssertFalse(on)
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testPermissionTurnedOffInSettingsSchedulesNothing() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        center.status = .denied
        await scheduler.refresh()
        XCTAssertTrue(scheduler.optedIn)
        XCTAssertEqual(scheduler.permission, .denied)
        XCTAssertEqual(center.pending.count, 0)
    }

    // The engine already cuts the list to the iOS limit of 64 pending notifications.
    func testTheAppSchedulesTheEnginesListAsHanded() async {
        let days: [String] = (0..<64).map { index in
            let month = index / 28 + 1, day = index % 28 + 1
            return String(format: "2027-%02d-%02d", month, day)
        }
        engineOutput = reminders(epoch: 0, days: days)
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertEqual(center.pending.map(\.identifier), engineOutput.notifications.map(\.id), "the engine's 64, in order")
    }

    func testTheTriggerTakesTheEnginesHour() {
        func hour(_ hour: Int?) -> Int? {
            let request = ReminderScheduler.request(for: .init(id: "reminder.2027-03-01", fireDay: "2027-03-01", categories: ["screening_colorectal"], hour: hour))
            return (request.trigger as? UNCalendarNotificationTrigger)?.dateComponents.hour
        }
        XCTAssertEqual(hour(7), 7, "the engine's hour wins")
        XCTAssertEqual(hour(nil), 9, "no hour from the engine: the fallback 9:00, never dropped")
    }

    func testARefillReplacesOurRemindersFromScratchAndLeavesOthersAlone() async {
        center.pending = [request("reminder.2026-12-01"), request("someone-else")]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        engineOutput = reminders(epoch: 0, days: ["2027-06-01"])
        await scheduler.refresh()
        XCTAssertEqual(Set(center.pending.map(\.identifier)), ["someone-else", "reminder.2027-06-01"])
    }

    func testAnEraseCancelsEveryReminderAndTurnsThemOff() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertEqual(center.pending.count, 2)
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertFalse(scheduler.optedIn, "an erase ends the opt-in; the user turns reminders on again")
        await scheduler.refresh()
        XCTAssertEqual(center.pending.count, 0)
        _ = await scheduler.optIn()
        XCTAssertEqual(center.pending.count, 1)
    }

    func testTheOptInSurvivesARelaunchInTheRecordsFolder() async {
        _ = await scheduler().optIn()
        let relaunched = scheduler()
        XCTAssertTrue(relaunched.optedIn)
        // Kept in the non-backed-up record folder so a restored phone starts with reminders off.
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    func testAnUnreadableRecordLeavesPendingRemindersAndTheOptIn_US25_AC91() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        engineFails = true
        await scheduler.refresh()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-01-15", "reminder.2027-03-01"], "a failed read removes nothing")
        XCTAssertNil(scheduler.reminders)
        XCTAssertTrue(scheduler.optedIn, "a failed read is not an erase")
        engineFails = false
        engineOutput = reminders(epoch: 0, days: ["2027-06-01"])
        await scheduler.refresh()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-06-01"], "the next good read replaces them")
    }

    func testANewLaunchThatCannotReadTheRecordLeavesPendingReminders_US25_AC91() async {
        _ = await scheduler().optIn()
        engineFails = true
        let relaunched = scheduler()
        await relaunched.refresh()
        XCTAssertEqual(center.pending.count, 2)
        XCTAssertTrue(relaunched.optedIn)
    }

    func testTurningRemindersOffRemovesThemWhenTheRecordCannotBeRead_US25_AC91() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        engineFails = true
        await scheduler.optOut()
        XCTAssertEqual(center.pending.count, 0)
    }

    func testAnOptInFileThePhoneCannotReadIsKept_US25_AC91() async throws {
        _ = await scheduler().optIn()
        let file = folder.appending(path: "reminders-opt-in")
        let path = file.path(percentEncoded: false)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: path)
        engineFails = true
        let locked = scheduler()
        await locked.refresh()
        XCTAssertTrue(FileManager.default.fileExists(atPath: path), "not an answer of off")
        XCTAssertEqual(center.pending.count, 2)

        engineFails = false
        await locked.refresh()
        XCTAssertEqual(center.pending.count, 2, "a readable record does not say reminders are off")

        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        await locked.refresh()
        XCTAssertTrue(locked.optedIn, "read at the next refresh, with no relaunch")
        XCTAssertEqual(center.pending.count, 2)
    }

    func testAnEraseOrTurningOffEndsRemindersWhoseOptInCannotBeRead_US25_AC91() async throws {
        let path = folder.appending(path: "reminders-opt-in").path(percentEncoded: false)
        for erase in [true, false] {
            _ = await scheduler().optIn()
            try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: path)
            engineFails = true
            let locked = scheduler()
            if erase { erasureCount += 1; await locked.refresh() } else { await locked.optOut() }
            XCTAssertEqual(center.pending.count, 0, "erase \(erase)")
            XCTAssertFalse(FileManager.default.fileExists(atPath: path), "erase \(erase)")
            engineFails = false
        }
    }

    func testAnUnreadOptInChangesOnlyByAnAnswerOrAnErase_US25_AC91() {
        let rows: [(ReminderEvent, SavedReminders, ReminderEffect?)] = [
            (.tappedOff, .known(.off), .refresh),
            (.tappedOn(attempt: 1), .known(.asking(attempt: 1)), .resnapshotAndAsk(attempt: 1)),
            (.erased, .known(.off), nil),
            (.read(epoch: 3), .unread, nil),
            (.read(epoch: nil), .unread, nil),
            (.compatible, .unread, nil),
            (.incompatible(epoch: nil), .unread, nil),
            (.asked(attempt: 1, granted: true, epoch: 0, askedAt: 0, lastRead: 0), .unread, nil),
        ]
        for (event, next, effect) in rows {
            let answer = SavedReminders.transition(.unread, event)
            XCTAssertEqual(answer.0, next, "\(event)")
            XCTAssertEqual(answer.1, effect, "\(event)")
        }
        XCTAssertEqual(SavedReminders.transition(.known(.on(epoch: 1)), .read(epoch: 2)).0, .known(.off), "a known mode moves as before")
    }

    func testAGrantWithAnUnreadableRecordIsNotReportedAsARefusal() async {
        engineFails = true
        let scheduler = scheduler()
        let on = await scheduler.optIn()
        XCTAssertFalse(on)
        XCTAssertEqual(scheduler.permission, .allowed, "the switch must not send the user to Settings")
    }

    func testTurningRemindersOffRedrawsTheSwitch() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        let redrawn = expectation(description: "the section is told the opt-in changed")
        withObservationTracking { _ = scheduler.optedIn } onChange: { redrawn.fulfill() }
        await scheduler.optOut()
        await fulfillment(of: [redrawn], timeout: 1)
    }

    func testOptingOutCancelsEverything() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        await scheduler.optOut()
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testTheLockScreenSaysOnlyThatACheckUpIsDue() throws {
        let request = ReminderScheduler.request(for: .init(id: "reminder.2027-03-01", fireDay: "2027-03-01", categories: ["screening_colorectal"], hour: 9))
        XCTAssertEqual(request.identifier, "reminder.2027-03-01")
        XCTAssertEqual(request.content.title, "Dr Brad")
        XCTAssertEqual(request.content.body, "A check-up is due. Open the app to see which.")
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        XCTAssertFalse(trigger.repeats)
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = .autoupdatingCurrent
        XCTAssertEqual(trigger.dateComponents, DateComponents(calendar: gregorian, year: 2027, month: 3, day: 1, hour: 9))
    }

    func testTheReminderShowsOnItsDayWhateverCalendarThePhoneUses() throws {
        let request = ReminderScheduler.request(for: .init(id: "reminder.2099-03-01", fireDay: "2099-03-01", categories: ["screening_colorectal"], hour: 9))
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = .current
        let nineOnTheDay = try XCTUnwrap(gregorian.date(from: DateComponents(year: 2099, month: 3, day: 1, hour: 9)))
        // Engine days are Gregorian. Without a calendar, iOS uses the phone’s calendar.
        for identifier in [Calendar.Identifier.buddhist, .japanese, .islamicUmmAlQura, .persian, .hebrew] {
            var phone = Calendar(identifier: identifier)
            phone.timeZone = .current
            XCTAssertEqual((trigger.dateComponents.calendar ?? phone).date(from: trigger.dateComponents), nineOnTheDay, "\(identifier)")
        }
        XCTAssertNil(trigger.dateComponents.timeZone, "9:00 on the phone's clock, wherever the phone is")
        XCTAssertEqual(trigger.nextTriggerDate(), nineOnTheDay)
    }

    // iOS archives triggers. A fixed zone would fire at 9:00 in the old zone.
    func testTheReminderStaysAtNineOnThePhonesClockAfterAZoneChange() throws {
        let saved = ProcessInfo.processInfo.environment["TZ"]
        defer {
            if let saved { setenv("TZ", saved, 1) } else { unsetenv("TZ") }
            NSTimeZone.resetSystemTimeZone()
        }
        // NSTimeZone.default alone leaves the system zone unchanged.
        func movePhone(to zone: String) {
            setenv("TZ", zone, 1)
            NSTimeZone.resetSystemTimeZone()
        }
        movePhone(to: "America/New_York")
        let request = ReminderScheduler.request(for: .init(id: "reminder.2099-03-01", fireDay: "2099-03-01", categories: ["screening_colorectal"], hour: 9))
        let archived = try NSKeyedArchiver.archivedData(withRootObject: try XCTUnwrap(request.trigger), requiringSecureCoding: true)
        movePhone(to: "Pacific/Auckland")
        let auckland = try XCTUnwrap(TimeZone(identifier: "Pacific/Auckland"))
        XCTAssertEqual(TimeZone.current, auckland)
        let trigger = try XCTUnwrap(NSKeyedUnarchiver.unarchivedObject(ofClass: UNCalendarNotificationTrigger.self, from: archived))
        var there = Calendar(identifier: .gregorian)
        there.timeZone = auckland
        XCTAssertEqual(trigger.nextTriggerDate(), there.date(from: DateComponents(year: 2099, month: 3, day: 1, hour: 9)))
    }

    func testTheEngineGivesTheAnnualFloorForANewRecord() throws {
        let engine = try HealthEngine()
        let now = try Date("2026-10-21T08:00:00.000Z", strategy: .iso8601)
        let record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "UTC")!) }
        let out = try engine.blocking { [now] in try $0.reminders(recordJSON: record, now: now, deviceId: "test") }
        XCTAssertEqual(out.eraseEpoch, 0)
        XCTAssertEqual(out.upcoming.map(\.category), ["annual_checkin"])
        XCTAssertEqual(out.upcoming.first?.dueAt, "2027-10-21")
        XCTAssertEqual(out.notifications.first?.id, "reminder.2027-10-21")
        XCTAssertEqual(out.notifications.first?.hour, 9, "US-25 AC32: the real engine sends the hour")
    }

    private var firstSeenKept: Bool {
        FileManager.default.fileExists(atPath: folder.appending(path: "reminders-first-seen").path(percentEncoded: false))
    }

    // Follow-ups recur every 90 days from the day this phone first saw them.
    func testFollowUpFirstSeenDaysAreKeptOnThePhoneAndSentBack() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        _ = await scheduler().optIn()
        let relaunched = scheduler()
        engineOutput.firstSeen = nil
        await relaunched.refresh()
        XCTAssertEqual(sentFirstSeen.last, ["screening_colorectal:organize": "2026-11-05"])
        XCTAssertTrue(firstSeenKept)
    }

    func testFirstSeenDaysClearWhenNothingIsScheduled() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        await scheduler.optOut()
        await scheduler.refresh()
        XCTAssertEqual(sentFirstSeen.last, [:], "turned back on, a follow-up fires once more on its first morning")
        XCTAssertFalse(firstSeenKept)
    }

    func testFirstSeenDaysClearOnOptOutEvenWhenTheEngineFails() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertTrue(firstSeenKept)
        engineFails = true
        await scheduler.optOut()
        XCTAssertFalse(firstSeenKept)
        engineFails = false
        _ = await scheduler.optIn()
        XCTAssertEqual(sentFirstSeen.last, [:], "nothing kept: the engine starts the follow-up on its first morning")
    }

    func testAnEraseRemovesTheFirstSeenDays() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertTrue(firstSeenKept)
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        XCTAssertFalse(firstSeenKept)
    }

    private var optInKept: Bool {
        FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false))
    }

    func testAnEraseHeldWithNoRecordEndsReminders_US25_AC12b() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertTrue(optInKept)
        XCTAssertTrue(firstSeenKept)
        erasureCount = 1
        engineFails = true
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn, "the erase ends the opt-in though nothing could be read")
        XCTAssertFalse(optInKept)
        XCTAssertFalse(firstSeenKept)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testAnOptInAfterAHeldEraseHolds() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        erasureCount = 1
        engineFails = true
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn)
        engineFails = false
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        let on = await scheduler.optIn()
        XCTAssertTrue(on)
        XCTAssertEqual(center.pending.count, 1)
        await scheduler.refresh()
        XCTAssertTrue(scheduler.optedIn, "the erase was seen once; it ends nothing more")
        XCTAssertEqual(center.pending.count, 1)
    }

    func testAnOptInBeforeTheRefreshThatSeesTheEraseHolds_US25_AC12b() async {
        let scheduler = scheduler()
        erasureCount = 1
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        let on = await scheduler.optIn()
        XCTAssertTrue(on)
        await scheduler.refresh()
        XCTAssertTrue(scheduler.optedIn, "the erase came before the opt-in; it ends nothing")
        XCTAssertTrue(optInKept)
        XCTAssertEqual(center.pending.count, 1)
    }

    func testAllowNotificationsAfterAnUnseenHeldEraseStillEndsReminders_US25_AC12b() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        erasureCount = 1
        engineFails = true
        _ = await scheduler.optIn()
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertFalse(optInKept)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testARemoteEraseSeenHereEndsRemindersTheSameWay_US25_AC12b() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertFalse(optInKept)
        XCTAssertFalse(firstSeenKept)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testAnOwnDrawnEraseEndsRemindersExactlyOnce_US25_AC12b() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        let (asks, reads) = (center.permissionAsks, sentFirstSeen.count)
        erasureCount = 1
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        XCTAssertFalse(scheduler.optedIn)
        XCTAssertFalse(optInKept)
        XCTAssertFalse(firstSeenKept)
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertEqual(center.permissionAsks, asks, "no ask")
        XCTAssertEqual(sentFirstSeen.count, reads + 1, "one read: no refresh effect ran a second")
        let (afterErase, eraseEffect) = ReminderMode.transition(.on(epoch: 0), .erased)
        let (afterRead, readEffect) = ReminderMode.transition(afterErase, .read(epoch: 1))
        XCTAssertEqual([afterErase, afterRead], [.off, .off])
        XCTAssertEqual([eraseEffect, readEffect], [nil, nil])
    }

    func testAKillBetweenTheEraseAndTheRefreshEndsRemindersAtTheNextGoodRead_US25_AC12b() async {
        engineOutput.firstSeen = ["screening_colorectal:organize": "2026-11-05"]
        _ = await scheduler().optIn()
        erasureCount = 1
        erasureCount = 0
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        let relaunched = scheduler()
        XCTAssertTrue(relaunched.optedIn, "the saved opt-in, before any read")
        await relaunched.refresh()
        XCTAssertFalse(relaunched.optedIn)
        XCTAssertFalse(optInKept)
        XCTAssertFalse(firstSeenKept)
        XCTAssertEqual(center.pending.count, 0)
    }

    func testTheEngineAnswersFirstSeenDaysWhenAsked() throws {
        let engine = try HealthEngine()
        let now = try Date("2026-10-21T08:00:00.000Z", strategy: .iso8601)
        let record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "UTC")!) }
        let out = try engine.blocking { [now] in try $0.reminders(recordJSON: record, now: now, deviceId: "test", firstSeen: [:]) }
        XCTAssertEqual(out.firstSeen, [:], "no follow-up in a new record")
    }

    // Once permission is decided, iOS shows no alert to block a second tap.
    func testADoubleTapMidOptInAsksIOSOnce_US25_AC12b() async {
        center.holdsAnswers = true
        let scheduler = scheduler()
        let first = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        let second = Task { await scheduler.optIn() }
        await until { false }
        center.releaseAll()
        _ = await first.value
        _ = await second.value
        XCTAssertEqual(center.permissionAsks, 1, "one tap's worth of asking")
        XCTAssertTrue(scheduler.optedIn)
        XCTAssertEqual(center.pending.count, 2)
    }

    func testALateOptInCannotUndoALaterOptOut_US25_AC12b() async {
        center.holdsAnswers = true
        let scheduler = scheduler()
        let first = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        let second = Task { await scheduler.optIn() }
        await until { false }
        center.releaseFirst()
        _ = await first.value
        XCTAssertTrue(scheduler.optedIn, "the first answer turns reminders on")
        await scheduler.optOut()
        center.releaseAll()
        _ = await second.value
        XCTAssertFalse(scheduler.optedIn, "the user asked for off")
        XCTAssertEqual(center.pending.count, 0)
    }

    func testALateAnswerToAnOlderAskIsDropped_US25_AC12b() async {
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        center.holdsAnswers = true
        let reask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        await scheduler.optOut()
        center.releaseAll()
        _ = await reask.value
        XCTAssertFalse(scheduler.optedIn, "off x asked: the late answer is dropped")
        XCTAssertEqual(center.pending.count, 0)

        center.holdsAnswers = false
        _ = await scheduler.optIn()
        center.holdsAnswers = true
        let older = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        await scheduler.optOut()
        let newer = Task { await scheduler.optIn() }
        await until { self.center.held.count == 2 }
        center.releaseFirst()
        _ = await older.value
        XCTAssertFalse(scheduler.optedIn, "asking x an older attempt's answer: still asking")
        XCTAssertEqual(center.pending.count, 0)
        center.releaseFirst()
        _ = await newer.value
        XCTAssertTrue(scheduler.optedIn, "the newer ask's grant turns reminders on")
        XCTAssertEqual(center.pending.count, 2)
    }

    // The grant belongs to the record from before the erase.
    func testAnEraseDuringThePermissionAskLeavesRemindersOff_US25_AC12b() async {
        center.holdsAnswers = true
        let scheduler = scheduler()
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        center.releaseAll()
        _ = await ask.value
        XCTAssertFalse(scheduler.optedIn, "no reminders for the erased record")
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    func testAFailedReadBeforeTheAskStillCatchesAnEraseDuringIt_US25_AC12b() async {
        let scheduler = scheduler()
        await scheduler.refresh()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        await scheduler.refresh()
        center.releaseAll()
        _ = await ask.value
        XCTAssertFalse(scheduler.optedIn, "no reminders for the erased record")
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    func testAFailedReadBeforeTheAskFallsBackToTheLastGoodRead_US25_AC12b() async {
        let scheduler = scheduler()
        await scheduler.refresh()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        center.releaseAll()
        let on = await ask.value
        XCTAssertTrue(on, "the last good read matches the record after the grant")
        XCTAssertEqual(center.pending.count, 2)
    }

    func testAGrantWithNoGoodReadBeforeTheAskLeavesRemindersOff_US25_AC12b() async {
        engineFails = true
        let scheduler = scheduler()
        center.holdsAnswers = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "never read: fail safe")
        XCTAssertEqual(center.pending.count, 0)
        center.holdsAnswers = false
        let again = await scheduler.optIn()
        XCTAssertTrue(again, "the next tap, with the record read, turns reminders on")
        XCTAssertEqual(center.pending.count, 2)
    }

    func testASwitchDownThenAnEraseDuringTheAskLeavesRemindersOff_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 2, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "A's epoch 5 never vouches for B's erase to 2")
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    func testASwitchUpAndBackThenAnEraseDuringTheAskLeavesRemindersOff_US25_AC12b() async {
        let scheduler = scheduler()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        engineOutput = reminders(epoch: 3, days: ["2027-01-15"])
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "B's epoch 3 never vouches for A's erase to 1")
        XCTAssertEqual(center.pending.count, 0)
        center.holdsAnswers = false
        await scheduler.refresh()
        let again = await scheduler.optIn()
        XCTAssertTrue(again, "the next tap, with A read, turns reminders on")
        XCTAssertEqual(center.pending.count, 1)
    }

    func testAGoodReadAfterASwitchRestoresTheFallback_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        engineOutput = reminders(epoch: 1, days: ["2027-01-15", "2027-03-01"])
        center.holdsAnswers = true
        engineFails = true
        let first = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        center.releaseAll()
        let before = await first.value
        XCTAssertFalse(before, "A's epoch 5 is not B's: no fallback yet")
        center.holdsAnswers = false
        await scheduler.refresh()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        center.releaseAll()
        let on = await ask.value
        XCTAssertTrue(on, "B's own last good read matches B after the grant")
        XCTAssertEqual(center.pending.count, 2)
    }

    func testTheWindowBeforeTheCloudOpensNeverVouchesForTheCloudRecord_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 2, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "the phone's epoch 5 never vouches for the cloud's erase to 2")
        XCTAssertEqual(center.pending.count, 0)
    }

    // Until the cloud record is drawn, a refresh still reads the phone’s copy.
    // The draw must signal a second source change.
    func testARefreshBetweenTheOpenAndTheDrawNeverVouchesForTheCloudRecord_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        await scheduler.refresh()
        engineOutput = reminders(epoch: 1, days: ["2027-01-15"])
        scheduler.recordSourceChanged()
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 2, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "the phone's epoch 5 never vouches for the cloud's erase to 2")
        XCTAssertEqual(center.pending.count, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "reminders-opt-in").path(percentEncoded: false)))
    }

    func testRootViewsKeyCarriesTheDrawnRecordsEpoch_US25_AC12b() async throws {
        let (store, records) = try phoneStoreAtEpoch5()

        let cloud = ShownRecord(source: "google-drive", shownSession: 7, store: store)
        XCTAssertEqual(cloud.epoch, 5, "the drawn epoch is carried")
        XCTAssertEqual(cloud.source, "google-drive")
        let phone = ShownRecord(source: "", shownSession: nil, store: store)
        XCTAssertEqual(phone.epoch, 5)
        XCTAssertEqual(phone.source, "", "the phone's record: no source")
        XCTAssertTrue(phone.open, "the store is on the phone's record: open (S73)")

        try FileManager.default.removeItem(at: records)
        await store.showPhone().value
        XCTAssertNil(store.myData, "fixture: no drawn record")
        let undrawn = ShownRecord(source: "dropbox", shownSession: nil, store: store)
        XCTAssertNil(undrawn.epoch, "no drawn record gives no epoch")
        XCTAssertEqual(undrawn.source, "dropbox")
    }

    private func phoneStoreAtEpoch5() throws -> (RecordStore, URL) {
        let records = folder.appending(path: "record")
        try FileManager.default.createDirectory(at: records, withIntermediateDirectories: true)
        let file = records.appending(path: "health-roadmap.json")
        let engine = try HealthEngine()
        _ = try RecordStore(folder: records, engine: engine, deviceId: "ios-test")
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        var meta = try XCTUnwrap(record["meta"] as? [String: Any])
        meta["eraseEpoch"] = 5
        meta["erasedAt"] = (meta["updatedAt"] as? String) ?? "2026-01-01T00:00:00.000Z"
        record["meta"] = meta
        record["erasedRows"] = ["fromEpoch": 5, "ids": [String]()]
        try JSONSerialization.data(withJSONObject: record).write(to: file)
        let store = try RecordStore(folder: records, engine: engine, deviceId: "ios-test")
        XCTAssertEqual(store.myData?.eraseEpoch, 5, "fixture: the drawn record is at epoch 5")
        return (store, records)
    }

    func testOpenIsTheSourcesOwnRecordDrawn_S72_S73() {
        let rows: [(source: String, shown: Int?, drawn: Int?, phoneDrawn: Bool, want: Bool)] = [
            ("dropbox", nil, nil, false, false), ("dropbox", 7, nil, false, false), ("dropbox", nil, 7, false, false),
            ("dropbox", 7, 7, false, true), ("dropbox", 8, 7, false, false), ("dropbox", nil, nil, true, false),
            ("", nil, nil, true, true), ("", nil, 7, false, false), ("", nil, nil, false, false),
        ]
        for row in rows {
            XCTAssertEqual(ShownRecord.open(source: row.source, shown: row.shown, drawn: row.drawn, phoneDrawn: row.phoneDrawn), row.want, "\(row)")
        }
    }

    func testTheCloudsDrawFlipsOpenEvenAtAnEqualEpoch_S72() async throws {
        let (store, _) = try phoneStoreAtEpoch5()
        let before = ShownRecord(source: "dropbox", shownSession: 7, store: store)
        XCTAssertFalse(before.open, "the session is open but the phone's copy is drawn")
        XCTAssertEqual(before.epoch, 5)

        await store.showCloud(HealthEngine.CloudView(record: store.recordJSON, erase: "e", session: 7)).value
        XCTAssertEqual(store.source.session, 7, "fixture: the cloud's record is drawn")
        let after = ShownRecord(source: "dropbox", shownSession: 7, store: store)
        XCTAssertTrue(after.open, "the shown session's record is drawn")
        XCTAssertEqual(after.epoch, 5, "the cloud's epoch")
        XCTAssertNotEqual(before, after, "the draw changes the key at an equal epoch")
        XCTAssertFalse(ShownRecord(source: "dropbox", shownSession: 8, store: store).open, "a newer session's record is not drawn yet")
    }

    func testThePhonesLandFlipsOpenEvenAtAnEqualEpoch_S73() async throws {
        let (store, _) = try phoneStoreAtEpoch5()
        await store.showCloud(HealthEngine.CloudView(record: store.recordJSON, erase: "e", session: 7)).value
        XCTAssertNotNil(store.source.erase, "fixture: the cloud's record is drawn")

        let landing = store.showPhone()
        let before = ShownRecord(source: "", shownSession: nil, store: store)
        XCTAssertFalse(before.open, "the source is local but the cloud's record is still drawn")
        XCTAssertEqual(before.epoch, 5)

        await landing.value
        XCTAssertNil(store.source.erase, "fixture: the phone's record is drawn")
        let after = ShownRecord(source: "", shownSession: nil, store: store)
        XCTAssertTrue(after.open, "the phone's record is drawn")
        XCTAssertEqual(after.epoch, 5, "the phone's epoch, equal to the cloud's")
        XCTAssertNotEqual(before, after, "the land changes the key at an equal epoch")
    }

    // The source changes at disconnect and again when the phone’s copy lands.
    // Identical JSON triggers no refresh.
    func testADisconnectToAnEqualRecordKeepsTheRemindersScheduled_S73() async {
        engineOutput = reminders(epoch: 0, days: ["2027-01-15", "2027-03-01"])
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        let scheduled = center.pending.map(\.identifier)
        XCTAssertEqual(scheduled, ["reminder.2027-01-15", "reminder.2027-03-01"])
        let reads = sentFirstSeen.count

        scheduler.recordSourceChanged()
        scheduler.recordSourceChanged()
        XCTAssertEqual(sentFirstSeen.count, reads, "a bump reads nothing")
        XCTAssertEqual(center.pending.map(\.identifier), scheduled, "a bump removes nothing: the reminders stay")
        XCTAssertTrue(scheduler.optedIn)

        await scheduler.refresh()
        XCTAssertEqual(center.pending.map(\.identifier), scheduled, "the same record schedules the same days")
    }

    func testASwitchWhoseNewCloudNeverDrawsReschedulesFromTheShownRecord_S72() async {
        engineOutput = reminders(epoch: 0, days: ["2027-01-15", "2027-03-01"])
        let scheduler = scheduler()
        _ = await scheduler.optIn()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-01-15", "reminder.2027-03-01"])
        scheduler.recordSourceChanged()
        engineOutput = reminders(epoch: 0, days: ["2027-06-01"])
        await scheduler.refresh()
        scheduler.recordSourceChanged()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-06-01"], "Dropbox's days are gone")
        engineFails = true
        await scheduler.refresh()
        XCTAssertEqual(center.pending.map(\.identifier), ["reminder.2027-06-01"], "a failed read schedules nothing and removes nothing")
    }

    func testARefreshInFlightAcrossASwitchNeverBecomesTheFallback_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        holdsReads = true
        let refresh = Task { await scheduler.refresh() }
        await until { self.heldReads.count == 1 }
        holdsReads = false
        scheduler.recordSourceChanged()
        heldReads.removeFirst().resume()
        await refresh.value
        center.holdsAnswers = true
        engineFails = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        engineFails = false
        engineOutput = reminders(epoch: 2, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "A's late read never vouches for B's erase to 2")
        XCTAssertEqual(center.pending.count, 0)
    }

    func testASwitchDuringThePermissionAskLeavesRemindersOff_US25_AC12b() async {
        engineOutput = reminders(epoch: 5, days: ["2027-01-15"])
        let scheduler = scheduler()
        await scheduler.refresh()
        center.holdsAnswers = true
        let ask = Task { await scheduler.optIn() }
        await until { self.center.held.count == 1 }
        scheduler.recordSourceChanged()
        engineOutput = reminders(epoch: 2, days: ["2027-01-15"])
        center.releaseAll()
        let on = await ask.value
        XCTAssertFalse(on, "A's reads never vouch for B's erase to 2")
        XCTAssertEqual(center.pending.count, 0)
    }

    private func until(_ done: () -> Bool) async {
        for _ in 0..<200 where !done() { await Task.yield() }
    }

    private func request(_ id: String) -> UNNotificationRequest {
        UNNotificationRequest(identifier: id, content: UNMutableNotificationContent(), trigger: nil)
    }
}

@MainActor
final class FakeNotificationCenter: NotificationScheduling {
    var pending: [UNNotificationRequest] = []
    var grants = true
    var status = NotificationPermission.notAsked
    var permissionAsks = 0
    // The iOS permission answer arrives after an XPC hop.
    var holdsAnswers = false
    private(set) var held: [CheckedContinuation<Void, Never>] = []

    func releaseFirst() { if !held.isEmpty { held.removeFirst().resume() } }
    func releaseAll() { while !held.isEmpty { releaseFirst() } }

    func requestPermission() async throws -> Bool {
        permissionAsks += 1
        if holdsAnswers { await withCheckedContinuation { held.append($0) } }
        status = grants ? .allowed : .denied
        return grants
    }

    func permission() async -> NotificationPermission { status }

    func pendingIdentifiers() async -> [String] { pending.map(\.identifier) }

    func removePending(_ identifiers: [String]) {
        pending.removeAll { identifiers.contains($0.identifier) }
    }

    func add(_ request: UNNotificationRequest) async throws {
        pending.removeAll { $0.identifier == request.identifier }
        pending.append(request)
    }
}
