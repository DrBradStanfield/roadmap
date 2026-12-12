// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 8ab021a20875374a

import Foundation

struct ChatEditLine: Decodable, Equatable, Sendable {
    let text: String
    var replaces: String?
}

struct ChatEditMedications: Decodable, Equatable, Sendable {
    let lines: [ChatEditLine]
    var undo: OpaqueJSON?
    var refusal: String?
}

struct ChatEditReview: Decodable, Equatable, Sendable {
    let lines: [ChatEditLine]
    var refusal: String?
    var seen: OpaqueJSON?
}

struct ChatEditsPreview: Decodable, Equatable, Sendable {
    var medications: ChatEditMedications?
    var review: ChatEditReview?
}

struct HistoryEgfr: Decodable, Equatable, Sendable {
    let day: String
    let source: String
}

struct HistoryMarker: Decodable, Equatable, Sendable {
    let id: String
    let day: String
    let label: String
}

struct MetricHistory: Decodable, Equatable, Sendable {
    let metric: String
    let label: String
    let unit: String
    let rows: [MetricHistoryRow]
    var unitsNote: String?
    var plan: HistoryEgfr?
    var trend: [Double]?
    let excluded: Bool
    var markers: Lenient<[Lenient<HistoryMarker>]>?
}

struct MetricHistoryRow: Decodable, Equatable, Sendable {
    let id: String
    let value: String
    let day: String
    let status: String
    let current: Bool
    let correction: Bool
    var systolic: String?
    var diastolic: String?
    var systolicLimit: String?
    var diastolicLimit: String?
    var systolicValue: Double?
    var diastolicValue: Double?
    var pairIds: [String]?
    var bound: Double?
    var note: String?
    var unit: String?
    var number: Double?
    var source: String?
}

struct PhoneReminders: Decodable, Equatable, Sendable {
    let eraseEpoch: Int
    let upcoming: [ReminderItem]
    let notifications: [ReminderNotification]
    var firstSeen: [String: String]?
}

struct ReminderItem: Decodable, Equatable, Sendable {
    let category: String
    let group: String
    let label: String
    let dueAt: String
    let overdue: Bool
    let dueText: String
}

struct ReminderNotification: Decodable, Equatable, Sendable {
    let id: String
    let fireDay: String
    let categories: [String]
    var hour: Int?
}
