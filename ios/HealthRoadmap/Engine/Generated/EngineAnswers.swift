// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: c0305d027f82ace7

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

enum CloudCloseAnswer: Equatable, Sendable {
    case none, closed, copied, unreachable
    case unknown(String)

    init(_ text: String) {
        switch text {
        case "none": self = .none
        case "closed": self = .closed
        case "copied": self = .copied
        case "unreachable": self = .unreachable
        default: self = .unknown(text)
        }
    }
}

struct CloudEraseAnswer: Decodable, Equatable, Sendable {
    let success: Bool
    var error: String?
    let erased: Bool
    var chatErased: Bool
    var cloudChatErased: Bool
    var cloudChatProblem: String?
    var warning: String?
    var view: CloudRecordView?

    private enum Key: String, CodingKey { case success, error, erased, chatErased, cloudChatErased, cloudChatProblem, warning, view }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        success = try c.decode(Bool.self, forKey: .success)
        error = try? c.decode(String.self, forKey: .error)
        erased = try c.decode(Bool.self, forKey: .erased)
        chatErased = (try? c.decode(Bool.self, forKey: .chatErased)) ?? false
        cloudChatErased = (try? c.decode(Bool.self, forKey: .cloudChatErased)) ?? false
        cloudChatProblem = try? c.decode(String.self, forKey: .cloudChatProblem)
        warning = try? c.decode(String.self, forKey: .warning)
        view = try? c.decode(CloudRecordView.self, forKey: .view)
    }
}

enum CloudFlushAnswer: Equatable, Sendable {
    case saved, failed
    case unknown(String)

    init(_ text: String) {
        switch text {
        case "saved": self = .saved
        case "failed": self = .failed
        default: self = .unknown(text)
        }
    }
}

struct CloudRecordView: Decodable, Equatable, Sendable {
    let record: String
    let erase: String
    let session: Int
    var order: Int? = nil
    var eraseEpoch: Int?
}

enum CloudRefreshAnswer: Equatable, Sendable {
    case changed, same
    case unknown(String)

    init(_ text: String) {
        switch text {
        case "changed": self = .changed
        case "same": self = .same
        default: self = .unknown(text)
        }
    }
}

struct HealthWrite: Codable, Equatable, Sendable {
    let syncId: String
    let version: Int64
    let day: String
    let values: [String: Double]
}

struct HistoryMarker: Decodable, Equatable, Sendable {
    let id: String
    let day: String
    let label: String
}

enum LibraryBlock: Decodable, Equatable, Hashable, Sendable {
    case paragraph(String)
    case bullets([String])
    case steps([String])
    case view(label: String, paragraphs: [String])
    case note(String)

    private enum Key: String, CodingKey {
        case kind, text, items, label, paragraphs
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "paragraph":
            self = try .paragraph(json.decode(String.self, forKey: .text))
        case "bullets":
            self = try .bullets(json.decode([String].self, forKey: .items))
        case "steps":
            self = try .steps(json.decode([String].self, forKey: .items))
        case "view":
            self = try .view(label: json.decode(String.self, forKey: .label), paragraphs: json.decode([String].self, forKey: .paragraphs))
        case "note":
            self = try .note(json.decode(String.self, forKey: .text))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: json, debugDescription: "unknown block kind")
        }
    }
}

struct LibraryGroup: Decodable, Equatable, Sendable {
    let title: String
    let pages: [LibrarySummary]
}

struct LibraryIndex: Decodable, Equatable, Sendable {
    let groups: [LibraryGroup]
}

struct LibraryLink: Decodable, Hashable, Sendable {
    let id: String
    let title: String
}

struct LibraryPage: Decodable, Equatable, Sendable {
    let id: String
    let title: String
    let summary: String
    let group: String
    let sections: [LibrarySection]
    let sources: [LibrarySource]
}

struct LibrarySection: Equatable, Sendable {
    let heading: String
    let blocks: [LibraryBlock]
}

struct LibrarySource: Decodable, Hashable, Sendable {
    let label: String
    let url: String
}

struct LibrarySummary: Decodable, Hashable, Sendable {
    let id: String
    let title: String
    let summary: String
}

struct MetricHistory: Decodable, Equatable, Sendable {
    let metric: String
    let label: String
    let unit: String
    let rows: [MetricHistoryRow]
    var unitsNote: String?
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
    var unit: String?
    var number: Double?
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
