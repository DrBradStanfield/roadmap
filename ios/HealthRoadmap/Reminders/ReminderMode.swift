/// Recheck iOS permission after a change in Settings.
/// Consent and cloud pauses survive launch. A pending ask resets to off.
enum ReminderMode: Equatable {
    case off
    case asking(attempt: Int)
    case on(epoch: Int)
    /// An unknown cloud erase count pauses delivery. A higher count ends consent.
    case paused(epoch: Int?)

    nonisolated var consent: Int? {
        switch self {
        case .on(let epoch): epoch
        case .paused(let epoch): epoch
        case .off, .asking: nil
        }
    }

    nonisolated static func transition(_ mode: ReminderMode, _ event: ReminderEvent) -> (ReminderMode, ReminderEffect?) {
        switch (mode, event) {
        case (_, .incompatible(.none)): (.paused(epoch: mode.consent), nil)
        case (.on(let saved), .incompatible(.some(let epoch))) where epoch > saved,
             (.paused(.some(let saved)), .incompatible(.some(let epoch))) where epoch > saved: (.paused(epoch: nil), nil)
        case (.paused(.some(let saved)), .incompatible(.some(_))): (.on(epoch: saved), nil)
        case (_, .incompatible(.some(_))): (mode, nil)
        case (.paused(let epoch), .compatible): (epoch.map { .on(epoch: $0) } ?? .off, nil)
        case (_, .compatible): (mode, nil)
        case (.paused, .tappedOff): (.paused(epoch: nil), .refresh)
        case (.paused(let saved?), .read(let epoch?)) where epoch > saved: (.paused(epoch: nil), nil)
        case (.paused, .tappedOn), (.paused, .asked), (.paused, .read): (mode, nil)
        // Even an erase held with no record to read ends the opt-in.
        case (_, .erased): (.off, nil)
        // An erase before this tap must not end the new opt-in on refresh.
        case (.off, .tappedOn(let attempt)): (.asking(attempt: attempt), .resnapshotAndAsk(attempt: attempt))
        case (.off, .tappedOff), (.off, .asked), (.off, .read): (.off, nil)

        case (.asking, .tappedOn): (mode, nil)
        case (.asking, .tappedOff): (.off, .refresh)
        case (.asking(let current), .asked(let attempt, let granted, let epoch, let askedAt, let lastRead)):
            if attempt != current { (mode, nil) }
            // An erase while iOS answered means the grant was for the previous record.
            // Without a good read before the ask, an erase cannot be ruled out.
            else if granted, let epoch, let before = askedAt ?? lastRead, before >= epoch { (.on(epoch: epoch), .refresh) }
            else { (.off, .refresh) }
        case (.asking, .read): (mode, nil)

        // Do not resnapshot. An unseen erase must still end the opt-in.
        case (.on, .tappedOn(let attempt)): (mode, .askPermission(attempt: attempt))
        case (.on, .tappedOff): (.off, .refresh)
        case (.on, .asked): (mode, .refresh)
        // A failed read (nil) is not an erase.
        case (.on(let epoch), .read(let read)): (read == nil || read == epoch ? mode : .off, nil)
        }
    }
}

/// The mode as this phone saved it. An opt-in file that is there but cannot be read is unread, never off.
enum SavedReminders: Equatable {
    case unread
    case known(ReminderMode)

    nonisolated static func transition(_ saved: SavedReminders, _ event: ReminderEvent) -> (SavedReminders, ReminderEffect?) {
        switch (saved, event) {
        case (.known(let mode), _):
            let (next, effect) = ReminderMode.transition(mode, event)
            return (.known(next), effect)
        // The person's own answer, or an erase, replaces whatever the file says.
        case (.unread, .tappedOff): return (.known(.off), .refresh)
        case (.unread, .tappedOn), (.unread, .erased): return transition(.known(.off), event)
        case (.unread, .incompatible), (.unread, .compatible), (.unread, .asked), (.unread, .read): return (.unread, nil)
        }
    }
}

enum ReminderEvent: Equatable {
    case incompatible(epoch: Int?)
    case compatible
    /// The attempt is the scheduler's token.
    case tappedOn(attempt: Int)
    case tappedOff
    /// `epoch` is read after a grant. `askedAt` is nil if the initial read failed.
    /// `lastRead` is the last good read before the ask, nil if never read.
    case asked(attempt: Int, granted: Bool, epoch: Int?, askedAt: Int?, lastRead: Int?)
    /// A nil epoch means the record could not be read.
    case read(epoch: Int?)
    /// An erase since the last refresh, made here or taken in, drawn or not.
    case erased
}

enum ReminderEffect: Equatable {
    case askPermission(attempt: Int)
    /// Take the store's erase count afresh before asking.
    case resnapshotAndAsk(attempt: Int)
    /// Rebuild pending notifications from mode: add when on and allowed, else only remove.
    case refresh
}
