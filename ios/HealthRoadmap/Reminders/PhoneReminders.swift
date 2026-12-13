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
        do {
            return try doorRemindersJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, firstSeenJson: firstSeenJSON)
        } catch let error as EngineError {
            guard case .refused(_, .recordTooNew, _) = error,
                  let record = try? JSONDecoder().decode(NewerReminderRecord.self, from: Data(recordJSON.utf8)),
                  (0...1_000_000_000_000).contains(record.meta.eraseEpoch) else { throw error }
            throw record
        }
    }
}

/// The engine refuses on schemaVersion alone, before it checks anything else, so the file's
/// shape is unchecked: read only its integer header, with health-core's MAX_COUNTER bound
/// (US-25 AC16j). A header that does not read leaves the refusal as it was.
struct NewerReminderRecord: Decodable, Error {
    struct Meta: Decodable { let eraseEpoch: Int }
    let schemaVersion: Int
    let meta: Meta
}
