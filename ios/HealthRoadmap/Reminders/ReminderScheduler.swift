import Foundation
import Observation
import UserNotifications

/// Keeps the phone's pending notifications equal to what the engine says is due
/// (US-25 AC12, ios/architecture.md D7). No server and no email: iOS delivers them.
///
/// Every refresh rebuilds from scratch: remove our pending ones, add the engine's
/// soonest batch (the engine cuts it to iOS's 64). The app refreshes on launch, on return to the
/// foreground and on every change to the record, so the batch refills itself.
///
/// The opt-in is this phone's: a small file beside the record, in the folder backups
/// leave out (D5), holding the record's erase epoch at the time. A restored phone
/// starts a new record, so it starts with reminders off. An erase moves the epoch, or the
/// store's erase count, made here or taken in (`ReminderEvent.erased`, even when its record
/// cannot be read, S52, S63), which ends the opt-in and cancels every reminder, so an erased record never
/// notifies (US-11). It is not written to the
/// record: the record's `reminderOptIn` is the web's email enrolment, with a server
/// token and an address, and a phone's notification permission is not one (D7).
@MainActor
@Observable
final class ReminderScheduler {
    /// What the engine last said; nil when the record could not be read.
    private(set) var reminders: PhoneReminders?
    /// The erase epoch of the last good read, kept through failed ones: the ask falls back to it.
    private var lastEpoch: Int?
    /// Bumped when another record shows or its drawn erase epoch moves: a read or an ask begun before it is stale (S41). A token, not a mode.
    private var generation = 0
    /// What iOS allows; nil until first asked.
    private(set) var permission: NotificationPermission?
    /// Consent and delivery share one mode. A launch mid-ask starts off (AC12b).
    private var mode: ReminderMode = .off {
        didSet { save() }
    }
    var optedIn: Bool { mode.consent != nil }
    /// Mints each ask's attempt, so a late answer to an older one is known: a token, not a mode.
    private var attempts = 0
    /// The store's erase count at the last refresh, or at a tap made while reminders are off,
    /// taken afresh by the transition's resnapshotAndAsk effect: a move means an erase here, even
    /// one held with no record to read (S52). A token, not a mode.
    private var seenErasures: Int

    /// Our notifications, and only ours, start with this.
    nonisolated static let prefix = "reminder."
    /// Insurance, never the normal path: the hour for a notification the engine sent without
    /// one, as a stale bundled engine would (an archive made without build-engine.mjs). The
    /// engine's `hour` always wins; a Node test keeps this equal to NOTIFY_HOUR (US-25 AC32).
    static let fallbackHour = 9

    private let center: NotificationScheduling
    private let optInFile: URL
    private let pauseFile: URL
    /// US-17 AC15: the engine's first-seen day per follow-up reminder, beside the opt-in.
    /// Never sent anywhere; kept only while reminders are scheduled.
    private let firstSeenFile: URL
    private let compute: @MainActor (_ firstSeen: [String: String]) async throws -> PhoneReminders
    /// The store's erase count (RecordStore.erasures).
    private let erasures: @MainActor () -> Int
    /// Refreshes run one after another, so two never interleave their removes and adds.
    private var last: Task<Void, Never>?

    /// `folder` is the record's (RecordStore.appFolder), left out of backups.
    init(center: NotificationScheduling, folder: URL, erasures: @escaping @MainActor () -> Int,
         compute: @escaping @MainActor (_ firstSeen: [String: String]) async throws -> PhoneReminders) {
        self.center = center
        self.compute = compute
        self.erasures = erasures
        seenErasures = erasures()
        optInFile = folder.appending(path: "reminders-opt-in")
        firstSeenFile = folder.appending(path: "reminders-first-seen")
        let saved: ReminderMode = (try? String(contentsOf: optInFile, encoding: .utf8)).flatMap { Int($0) }.map { .on(epoch: $0) } ?? .off
        // Cloud linked as CloudSync reads it; with none, a leftover pause file is dropped by save.
        let files = SyncFiles(folder: folder)
        pauseFile = files.remindersPaused
        if files.linkedProvider != nil, files.exists(pauseFile) {
            mode = ReminderMode.transition(saved, .incompatible(epoch: nil)).0
        } else { mode = saved }
        save()
    }

    /// Cloud evidence applies immediately, including while permission is pending.
    func cloudRead(_ event: ReminderEvent) {
        let before = mode
        _ = send(event)
        guard mode != before else { return }
        recordSourceChanged()
        Task { await refresh() }
    }

    private func save() {
        if let epoch = mode.consent {
            try? Data(String(epoch).utf8).write(to: optInFile, options: .atomic)
        } else {
            try? FileManager.default.removeItem(at: optInFile)
            if case .paused = mode { keepFirstSeen([:]) }
        }
        if case .paused = mode { try? Data().write(to: pauseFile, options: .atomic) }
        else { try? FileManager.default.removeItem(at: pauseFile) }
    }

    private func firstSeen() -> [String: String] {
        (try? Data(contentsOf: firstSeenFile)).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } ?? [:]
    }

    private func keepFirstSeen(_ seen: [String: String]) {
        if seen.isEmpty { try? FileManager.default.removeItem(at: firstSeenFile) }
        else if let data = try? JSONEncoder().encode(seen) { try? data.write(to: firstSeenFile, options: .atomic) }
    }

    /// Recomputes and reschedules.
    func refresh() async {
        let previous = last
        let task = Task { await previous?.value; await reschedule() }
        last = task
        await task.value
    }

    /// Asks iOS for permission, and on a yes turns reminders on under the record's current epoch.
    /// A tap while an ask is out asks nothing more (AC12b).
    func optIn() async -> Bool {
        attempts += 1
        await run(send(.tappedOn(attempt: attempts)))
        return optedIn
    }

    func optOut() async {
        await run(send(.tappedOff))
    }

    /// The record on screen became another one (phone or cloud, opened or drawn) or its erase epoch
    /// moved: the last good read was the old record's, so an ask whose own read fails has nothing
    /// to fall back to until the next good read (S41).
    func recordSourceChanged() {
        generation += 1
        lastEpoch = nil
    }

    private func send(_ event: ReminderEvent) -> ReminderEffect? {
        let (next, effect) = ReminderMode.transition(mode, event)
        if next != mode { mode = next }
        return effect
    }

    private func run(_ effect: ReminderEffect?) async {
        switch effect {
        case .askPermission(let attempt):
            let captured = generation
            let askedAt = (try? await compute(firstSeen()))?.eraseEpoch
            let lastRead = lastEpoch
            let granted = (try? await center.requestPermission()) ?? false
            let epoch = granted ? (try? await compute(firstSeen()))?.eraseEpoch : nil
            // A switch during the ask: both reads before it were the old record's (S41).
            let same = generation == captured
            await run(send(.asked(attempt: attempt, granted: granted, epoch: epoch,
                                  askedAt: same ? askedAt : nil, lastRead: same ? lastRead : nil)))
        case .resnapshotAndAsk(let attempt): seenErasures = erasures(); await run(.askPermission(attempt: attempt))
        case .refresh: await refresh()
        case nil: break
        }
    }

    private func reschedule() async {
        let started = generation
        let next: PhoneReminders?
        do { next = try await compute(firstSeen()) }
        catch let record as NewerReminderRecord {
            if generation == started, let epoch = mode.consent, record.meta.eraseEpoch > epoch { _ = send(.erased) }
            next = nil
        } catch { next = nil }
        reminders = next
        // A read begun before a switch is the old record's: it never becomes the fallback (S41).
        if let next, generation == started { lastEpoch = next.eraseEpoch }
        // An erase since the opt-in ends it. A failed read is not an erase: it only
        // cancels this round, and the next good read schedules again. An erase here ends it
        // even when its record could not be read (S52).
        let count = erasures()
        if count != seenErasures { seenErasures = count; _ = send(.erased) }
        _ = send(.read(epoch: next?.eraseEpoch))
        permission = await center.permission()
        // Off, refused or erased: the first-seen days go whatever the engine answered (or if it
        // failed), so turning reminders on again fires each follow-up on its first morning.
        if !optedIn || permission != .allowed { keepFirstSeen([:]) } else if let seen = next?.firstSeen { keepFirstSeen(seen) }

        let ours = await center.pendingIdentifiers().filter { $0.hasPrefix(Self.prefix) }
        center.removePending(ours)
        guard let next, case .on = mode, permission == .allowed else { return }
        // The engine's list is already cut to iOS's 64, soonest first, each with its hour (US-25 AC32).
        for notification in next.notifications {
            try? await center.add(Self.request(for: notification))
        }
    }

    /// The notification for one day. The lock screen can be read by anyone holding
    /// the phone, so it says only that a check-up is due; which one is inside the app (D7).
    /// At the engine's hour, or `fallbackHour` when it sent none, so no reminder is dropped.
    static func request(for notification: PhoneReminders.Notification) -> UNNotificationRequest {
        let hour = notification.hour ?? fallbackHour
        let content = UNMutableNotificationContent()
        content.title = "Dr Brad"
        content.body = "A check-up is due. Open the app to see which."
        content.sound = .default
        let parts = notification.fireDay.split(separator: "-").compactMap { Int($0) }
        // The engine's day is Gregorian. Without a calendar iOS reads it in the phone's,
        // so a Buddhist phone never fired and a Japanese one fired 2000 years late (as DayText).
        // A calendar keeps the zone it was made in after the phone moves; following the
        // phone's zone keeps 9:00 on the phone's clock.
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = .autoupdatingCurrent
        let day = DateComponents(calendar: gregorian, year: parts.first, month: parts.dropFirst().first,
                                 day: parts.dropFirst(2).first, hour: hour)
        let trigger = UNCalendarNotificationTrigger(dateMatching: day, repeats: false)
        return UNNotificationRequest(identifier: notification.id, content: content, trigger: trigger)
    }
}

/// Which record is on screen (RootView) and its drawn erase count. The phone's copy shows until a
/// connected cloud opens and its record is drawn, so "open" and the epoch are part of it. "Open"
/// is the source's own record drawn: a connected cloud's once its shown session's record is drawn,
/// not when the session opens (S72); the phone's once the store is on it, not while a Disconnect
/// still draws the cloud's (S73). So each draw changes the key even at an equal epoch. RootView
/// bumps the reminders' token on any change to it (S41), and only an open record is counted.
struct ShownRecord: Equatable {
    let source: String, open: Bool, epoch: Int?

    /// RootView's key: the drawn record's erase epoch, nil while none is drawn. The only way to
    /// build one, so no caller can leave the epoch out (as PR 1608's key did). `shownSession`:
    /// CloudConnection's, nil while no cloud session is open.
    @MainActor init(source: String, shownSession: Int?, store: RecordStore) {
        (self.source, epoch) = (source, store.myData?.eraseEpoch)
        open = Self.open(source: source, shown: shownSession, drawn: store.source.session, phoneDrawn: store.source.erase == nil)
    }

    /// The source's own record is drawn. Local (`source` empty): the store is on the phone's record
    /// (`phoneDrawn`). Connected: the shown session's record is drawn; nil on both sides is a cloud
    /// with no session open and the phone's copy drawn: not open.
    static func open(source: String, shown: Int?, drawn: Int?, phoneDrawn: Bool) -> Bool { source.isEmpty ? phoneDrawn : shown != nil && shown == drawn }
}
