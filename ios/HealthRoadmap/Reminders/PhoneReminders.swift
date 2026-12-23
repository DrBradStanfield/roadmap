import Foundation

extension PhoneReminders {
    typealias Item = ReminderItem
    typealias Notification = ReminderNotification
}

extension HealthEngine {
    func reminders(recordJSON: String, now: Date, deviceId: String, firstSeen: [String: String]? = nil) throws -> PhoneReminders {
        let firstSeenJSON = firstSeen.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) }
        return try doorRemindersJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, firstSeenJson: firstSeenJSON)
    }
}

extension ReminderHeader: Error {}

extension ReminderRefusal: DeclaredRefusal {
    func thrown(for error: HealthEngine.EngineError) -> (any Error)? {
        guard case .refused(_, .recordTooNew, _) = error else { return nil }
        return reminderHeader
    }
}
