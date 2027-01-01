import Foundation
import Observation
import UserNotifications

// Keep the opt-in on this phone. The record's reminderOptIn is for web email enrolment.
// A restored phone starts with reminders off.
@MainActor
@Observable
final class ReminderScheduler {
    // Nil when the record could not be read.
    private(set) var reminders: PhoneReminders?
    // Keep the last good erase epoch through failed reads for permission requests.
    private var lastEpoch: Int?
    // A record switch or erase epoch change makes earlier reads and requests stale.
    private var generation = 0
    // Nil until first asked.
    private(set) var permission: NotificationPermission?
    // A launch mid-request starts off.
    private var saved: SavedReminders = .unread {
        didSet { save() }
    }
    private var mode: ReminderMode { if case .known(let mode) = saved { mode } else { .off } }
    var optedIn: Bool { mode.consent != nil }
    // Identifies late answers to older permission requests.
    private var attempts = 0
    // A change in the store's erase count means an erase even with no record to read.
    private var seenErasures: Int

    // Only our notifications may use this prefix.
    nonisolated static let prefix = "reminder."
    // Keep this equal to NOTIFY_HOUR for engines that send no hour.
    static let fallbackHour = 9

    nonisolated static let optInName = "reminders-opt-in", firstSeenName = "reminders-first-seen"
    private let center: NotificationScheduling
    private let optInFile: URL
    private let pauseFile: URL
    private let files: SyncFiles
    // First-seen day per follow-up reminder. Never sent anywhere.
    private let firstSeenFile: URL
    private let compute: @MainActor (_ firstSeen: [String: String]) async throws -> PhoneReminders
    private let erasures: @MainActor () -> Int
    private let gate: PartsGate
    // Refreshes must never interleave their removes and adds.
    private var last: Task<Void, Never>?

    // Use the record's folder, which backups leave out.
    init(center: NotificationScheduling, folder: URL, erasures: @escaping @MainActor () -> Int, gate: PartsGate = PartsGate(),
         compute: @escaping @MainActor (_ firstSeen: [String: String]) async throws -> PhoneReminders) {
        self.center = center
        self.compute = compute
        self.erasures = erasures
        self.gate = gate
        seenErasures = erasures()
        optInFile = folder.appending(path: Self.optInName)
        firstSeenFile = folder.appending(path: Self.firstSeenName)
        files = SyncFiles(folder: folder)
        pauseFile = files.remindersPaused
        saved = load()
        save()
    }

    private func load() -> SavedReminders {
        let optIn = try? String(contentsOf: optInFile, encoding: .utf8)
        if optIn == nil, files.exists(optInFile) { return .unread }
        let mode: ReminderMode = optIn.flatMap { Int($0) }.map { .on(epoch: $0) } ?? .off
        guard files.linkedProvider != nil, files.exists(pauseFile) else { return .known(mode) }
        return .known(ReminderMode.transition(mode, .incompatible(epoch: nil)).0)
    }

    // Cloud evidence applies immediately, even while permission is pending.
    func cloudRead(_ event: ReminderEvent) {
        guard !gate.retired else { return }
        let before = saved
        _ = send(event)
        guard saved != before else { return }
        recordSourceChanged()
        Task { await refresh(.serving) }
    }

    private func save() {
        guard case .known(let mode) = saved else { return }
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

    func refresh(_ work: PartsGate.Work = .new) async {
        guard let ticket = gate.admit(work) else { return }
        let previous = last
        let task = Task { [gate] in
            await gate.carry(ticket) { await previous?.value; await reschedule() }
        }
        last = task
        await task.value
    }

    func optIn() async -> Bool {
        try? await gate.run {
            attempts += 1
            await run(send(.tappedOn(attempt: attempts)))
        }
        return optedIn
    }

    func optOut() async {
        try? await gate.run { await run(send(.tappedOff)) }
    }

    // A permission request must never fall back to the old record's erase epoch.
    func recordSourceChanged() {
        generation += 1
        lastEpoch = nil
    }

    private func send(_ event: ReminderEvent) -> ReminderEffect? {
        if saved == .unread { saved = load() }
        let (next, effect) = SavedReminders.transition(saved, event)
        if next != saved { saved = next }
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
        catch let header as ReminderHeader {
            if generation == started, let epoch = mode.consent, header.eraseEpoch > epoch { _ = send(.erased) }
            next = nil
        } catch { next = nil }
        reminders = next
        if let next, generation == started { lastEpoch = next.eraseEpoch }
        // An erase ends the opt-in even when its record cannot be read.
        // A failed read alone ends nothing.
        let count = erasures()
        if count != seenErasures { seenErasures = count; _ = send(.erased) }
        _ = send(.read(epoch: next?.eraseEpoch))
        permission = await center.permission()
        guard case .known = saved else { return }
        // Clear first-seen days so each follow-up fires on its first morning after opting in again.
        if !optedIn || permission != .allowed { keepFirstSeen([:]) } else if let seen = next?.firstSeen { keepFirstSeen(seen) }

        // Only a schedule worked out from a readable record replaces what is pending. One that cannot be read leaves it.
        // Off, erased or paused still removes, whatever could be read.
        if next == nil, case .on = mode { return }
        let ours = await center.pendingIdentifiers().filter { $0.hasPrefix(Self.prefix) }
        center.removePending(ours)
        guard let next, case .on = mode, permission == .allowed else { return }
        // The engine limits the list to iOS's 64 pending notifications, soonest first.
        for notification in next.notifications {
            try? await center.add(Self.request(for: notification))
        }
    }

    // Anyone holding the phone can read the lock screen. Show which check-up only inside the app.
    static func request(for notification: PhoneReminders.Notification) -> UNNotificationRequest {
        let hour = notification.hour ?? fallbackHour
        let content = UNMutableNotificationContent()
        content.title = "Dr Brad"
        content.body = "A check-up is due. Open the app to see which."
        content.sound = .default
        let parts = notification.fireDay.split(separator: "-").compactMap { Int($0) }
        // Without a Gregorian calendar iOS reads the engine's day in the phone's calendar.
        // Follow the phone's time zone to keep the hour local.
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = .autoupdatingCurrent
        let day = DateComponents(calendar: gregorian, year: parts.first, month: parts.dropFirst().first,
                                 day: parts.dropFirst(2).first, hour: hour)
        let trigger = UNCalendarNotificationTrigger(dateMatching: day, repeats: false)
        return UNNotificationRequest(identifier: notification.id, content: content, trigger: trigger)
    }
}

// A record switch must change the key even at an equal erase epoch.
struct ShownRecord: Equatable {
    let source: String, open: Bool, epoch: Int?

    // The erase epoch is nil while no record is drawn.
    // shownSession is nil while no cloud session is open.
    @MainActor init(source: String, shownSession: Int?, store: RecordStore) {
        (self.source, epoch) = (source, store.myData?.eraseEpoch)
        open = Self.open(source: source, shown: shownSession, drawn: store.source.session, phoneDrawn: store.source.erase == nil)
    }

    // Open means the source's own record is drawn. Two nil sessions do not mean a cloud is open.
    static func open(source: String, shown: Int?, drawn: Int?, phoneDrawn: Bool) -> Bool { source.isEmpty ? phoneDrawn : shown != nil && shown == drawn }
}
