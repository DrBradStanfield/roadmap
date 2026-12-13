import Foundation

/// What the engine says is due, and the days to notify (US-25 AC12). The slice of
/// `remindersJson` (ios/engine/reminders.ts) the app reads. Swift decides none of
/// it: the schedule is health-core's `computeReminderSchedule`, the one the web
/// pushes for its reminder emails.
extension PhoneReminders {
    typealias Item = ReminderItem
    typealias Notification = ReminderNotification
}

extension HealthEngine {
    /// The record's reminders, from the engine.
    func reminders(recordJSON: String, now: Date, deviceId: String, firstSeen: [String: String]? = nil) throws -> PhoneReminders {
        let firstSeenJSON = firstSeen.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) }
        return try doorRemindersJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, firstSeenJson: firstSeenJSON)
    }
}

extension ReminderHeader: Error {}

/// A newer record's checked header, thrown in place of its `record-too-new` refusal (US-25 AC76).
extension ReminderRefusal: DeclaredRefusal {
    func thrown(for error: HealthEngine.EngineError) -> (any Error)? {
        guard case .refused(_, .recordTooNew, _) = error else { return nil }
        return reminderHeader
    }
}
