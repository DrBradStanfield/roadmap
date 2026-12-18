// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 8c023a6538cf3b15

import Foundation

struct ChatConversation: Decodable, Equatable, Sendable {
    let id: String
    let title: String
    let createdAt: String
    let updatedAt: String
}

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

struct ChatMessage: Decodable, Equatable, Sendable {
    let id: String
    let role: String
    let content: String
    let createdAt: String
    var isFallback: Bool?
}

struct ChatRecorded: Decodable, Equatable, Sendable {
    let value: String
    var saved: Bool?
}

enum CloudCloseAnswer: Codable, Hashable, Sendable {
    case notOpen
    case closed
    case copied
    case unreachable
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [CloudCloseAnswer] = [.notOpen, .closed, .copied, .unreachable]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .notOpen: return "none"
        case .closed: return "closed"
        case .copied: return "copied"
        case .unreachable: return "unreachable"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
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
    var reason: EraseReason?
    var words: String?
    var cancel: [String]?

    private enum Key: String, CodingKey { case success, error, erased, chatErased, cloudChatErased, cloudChatProblem, warning, view, reason, words, cancel }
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
        reason = try? c.decode(EraseReason.self, forKey: .reason)
        words = try? c.decode(String.self, forKey: .words)
        cancel = try? c.decode([String].self, forKey: .cancel)
    }
}

enum CloudFlushAnswer: Codable, Hashable, Sendable {
    case saved
    case failed
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [CloudFlushAnswer] = [.saved, .failed]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .saved: return "saved"
        case .failed: return "failed"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct CloudRecordView: Decodable, Equatable, Sendable {
    let record: String
    let erase: String
    let session: Int
    var order: Int? = nil
    var eraseEpoch: Int?
}

enum CloudRefreshAnswer: Codable, Hashable, Sendable {
    case changed
    case same
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [CloudRefreshAnswer] = [.changed, .same]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .changed: return "changed"
        case .same: return "same"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct DocumentSaveAnswer: Decodable, Equatable, Sendable {
    let ok: Bool
    let record: String
    var erase: String?
    let saved: Int
    let unstored: Int
    let stored: Bool?
    let stale: Bool
}

enum EraseReason: Codable, Hashable, Sendable {
    case unreachable
    case notSaved
    case failed
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [EraseReason] = [.unreachable, .notSaved, .failed]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .unreachable: return "unreachable"
        case .notSaved: return "not-saved"
        case .failed: return "failed"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct FailedEvent: Decodable, Equatable, Sendable {
    var kind: SyncFailureKind?
    var eraseEpoch: Int?
    var phase: String?
    var eraseHeldWords: String?

    private enum Key: String, CodingKey { case kind, eraseEpoch, phase, eraseHeldWords }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        kind = try? c.decode(SyncFailureKind.self, forKey: .kind)
        eraseEpoch = try? c.decode(Int.self, forKey: .eraseEpoch)
        phase = try? c.decode(String.self, forKey: .phase)
        eraseHeldWords = try? c.decode(String.self, forKey: .eraseHeldWords)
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

struct PhoneEraseAnswer: Decodable, Equatable, Sendable {
    let record: String
    var chatHistory: String?
}

struct PhoneReminders: Decodable, Equatable, Sendable {
    let eraseEpoch: Int
    let upcoming: [ReminderItem]
    let notifications: [ReminderNotification]
    var firstSeen: [String: String]?
}

struct ReminderHeader: Decodable, Equatable, Sendable {
    let schemaVersion: Int
    let eraseEpoch: Int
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

struct ReminderRefusal: Decodable, Equatable, Sendable {
    var reminderHeader: ReminderHeader?
}

enum SyncedEvent: Codable, Hashable, Sendable {
    case noRead
    case read
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [SyncedEvent] = [.noRead, .read]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .noRead: return ""
        case .read: return "read"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

enum SyncFailureKind: Codable, Hashable, Sendable {
    case signIn
    case tooNew
    case storageFull
    case unreachable
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [SyncFailureKind] = [.signIn, .tooNew, .storageFull, .unreachable]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .signIn: return "sign-in"
        case .tooNew: return "too-new"
        case .storageFull: return "storage-full"
        case .unreachable: return "unreachable"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

extension ChatRecorded: SettledWhole {}
