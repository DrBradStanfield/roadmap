/// The reminders switch, as one named mode (US-25 AC12b, iPhone survey S7), changed only by
/// `transition`. iOS owns permission. Read it again after a change in Settings.
///
/// Consent and a cloud pause survive a launch. A launch mid-ask
/// starts off. While asking, a second tap asks nothing more, and an answer that lands after
/// the user turned reminders off, or for an attempt not current, is dropped.
enum ReminderMode: Equatable {
    case off
    case asking(attempt: Int)
    case on(epoch: Int)
    /// A newer cloud schema whose erase count is not known pauses delivery; a higher count ends consent.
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
        // A newer schema with no erase count to read: delivery pauses, consent kept.
        case (_, .incompatible(.none)): (.paused(epoch: mode.consent), nil)
        // A known count: a higher one is an erase and ends the opt-in; an equal or lower one rules
        // an erase out, so reminders stay on (from the phone's copy) or a pause lifts.
        case (.on(let saved), .incompatible(.some(let epoch))) where epoch > saved,
             (.paused(.some(let saved)), .incompatible(.some(let epoch))) where epoch > saved: (.paused(epoch: nil), nil)
        case (.paused(.some(let saved)), .incompatible(.some(_))): (.on(epoch: saved), nil)
        case (_, .incompatible(.some(_))): (mode, nil)
        case (.paused(let epoch), .compatible): (epoch.map { .on(epoch: $0) } ?? .off, nil)
        case (_, .compatible): (mode, nil)
        case (.paused, .tappedOff): (.paused(epoch: nil), .refresh)
        case (.paused(let saved?), .read(let epoch?)) where epoch > saved: (.paused(epoch: nil), nil)
        case (.paused, .tappedOn), (.paused, .asked), (.paused, .read): (mode, nil)
        // An erase here or taken in, even one held with no record to read: the opt-in ends (US-11).
        case (_, .erased): (.off, nil)
        // An erase before this tap is one the person opts in after: the next refresh must not end it.
        case (.off, .tappedOn(let attempt)): (.asking(attempt: attempt), .resnapshotAndAsk(attempt: attempt))
        case (.off, .tappedOff), (.off, .asked), (.off, .read): (.off, nil)

        case (.asking, .tappedOn): (mode, nil)
        case (.asking, .tappedOff): (.off, .refresh)
        case (.asking(let current), .asked(let attempt, let granted, let epoch, let askedAt, let lastRead)):
            if attempt != current { (mode, nil) }
            // An erase while iOS answered moved the epoch: the grant was for the record before
            // it (US-11). A failed read before the ask falls back to the last good read; with
            // none ever, an erase cannot be told, so the grant does not count.
            else if granted, let epoch, let before = askedAt ?? lastRead, before >= epoch { (.on(epoch: epoch), .refresh) }
            else { (.off, .refresh) }
        case (.asking, .read): (mode, nil)

        // "Allow notifications" asks again; the answer only changes what is scheduled. No
        // resnapshot: an unseen erase must still end the opt-in.
        case (.on, .tappedOn(let attempt)): (mode, .askPermission(attempt: attempt))
        case (.on, .tappedOff): (.off, .refresh)
        case (.on, .asked): (mode, .refresh)
        // An erase moved the epoch: the opt-in ends. A failed read (nil) is not an erase.
        case (.on(let epoch), .read(let read)): (read == nil || read == epoch ? mode : .off, nil)
        }
    }
}

enum ReminderEvent: Equatable {
    case incompatible(epoch: Int?)
    case compatible
    /// The switch turned on, or "Allow notifications"; the attempt is the scheduler's token.
    case tappedOn(attempt: Int)
    case tappedOff
    /// iOS's answer to an attempt, with the record's erase epoch read after a grant, the one
    /// read as the ask began (nil when the record could not be read), and the last good read's
    /// before the ask (nil when the record was never read).
    case asked(attempt: Int, granted: Bool, epoch: Int?, askedAt: Int?, lastRead: Int?)
    /// A refresh read the record: its erase epoch, or nil when it could not be read.
    case read(epoch: Int?)
    /// An erase reached the record since the last refresh, made here or taken in, drawn or not (S52, S63).
    case erased
}

enum ReminderEffect: Equatable {
    case askPermission(attempt: Int)
    /// Take the store's erase count afresh, then ask: a tap from off.
    case resnapshotAndAsk(attempt: Int)
    /// Rebuild the pending notifications from the mode: add when on and allowed, else only remove.
    case refresh
}
