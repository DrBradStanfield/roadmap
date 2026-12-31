// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

enum MoveTestAnswer: Codable, Equatable, Hashable, Sendable {
    case eligible(rowIds: [String], title: String)
    case preview(from: String, to: String, question: String, rows: [MoveTestRow], report: String? = nil, clashes: [MoveTestClash], success: String)
    case saved(record: String, erase: String? = nil)
    case changed(message: String)
    case invalid(reason: String, message: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, rowIds, title, from, to, question, rows, report, clashes, success, record, erase, message, reason
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "eligible":
            self = try .eligible(rowIds: json.decode([String].self, forKey: .rowIds), title: json.decode(String.self, forKey: .title))
        case "preview":
            self = try .preview(from: json.decode(String.self, forKey: .from), to: json.decode(String.self, forKey: .to), question: json.decode(String.self, forKey: .question), rows: json.decode([MoveTestRow].self, forKey: .rows), report: json.decodeIfPresent(String.self, forKey: .report), clashes: json.decode([MoveTestClash].self, forKey: .clashes), success: json.decode(String.self, forKey: .success))
        case "saved":
            self = try .saved(record: json.decode(String.self, forKey: .record), erase: json.decodeIfPresent(String.self, forKey: .erase))
        case "changed":
            self = try .changed(message: json.decode(String.self, forKey: .message))
        case "invalid":
            self = try .invalid(reason: json.decode(String.self, forKey: .reason), message: json.decode(String.self, forKey: .message))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .eligible(let rowIds, let title):
            try json.encode("eligible", forKey: .kind)
            try json.encode(rowIds, forKey: .rowIds)
            try json.encode(title, forKey: .title)
        case .preview(let from, let to, let question, let rows, let report, let clashes, let success):
            try json.encode("preview", forKey: .kind)
            try json.encode(from, forKey: .from)
            try json.encode(to, forKey: .to)
            try json.encode(question, forKey: .question)
            try json.encode(rows, forKey: .rows)
            try json.encodeIfPresent(report, forKey: .report)
            try json.encode(clashes, forKey: .clashes)
            try json.encode(success, forKey: .success)
        case .saved(let record, let erase):
            try json.encode("saved", forKey: .kind)
            try json.encode(record, forKey: .record)
            try json.encodeIfPresent(erase, forKey: .erase)
        case .changed(let message):
            try json.encode("changed", forKey: .kind)
            try json.encode(message, forKey: .message)
        case .invalid(let reason, let message):
            try json.encode("invalid", forKey: .kind)
            try json.encode(reason, forKey: .reason)
            try json.encode(message, forKey: .message)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct MoveTestClash: Codable, Equatable, Hashable, Sendable {
    let heldId: String
    let heading: String
    let held: String
    let moving: String
}

struct MoveTestRow: Codable, Equatable, Hashable, Sendable {
    let id: String
    let text: String
}

struct OnboardingAnswerResult: Codable, Equatable, Hashable, Sendable {
    let message: String?
    let editJson: String?
    let canContinue: Bool
}

struct OtherUnitOffer: Codable, Equatable, Hashable, Sendable {
    let unit: String
    let question: String
    let action: String
}

struct RemovableValue: Codable, Equatable, Hashable, Sendable {
    let rowId: String
    let ids: [String]
    let body: String
}

enum RemoveValueAnswer: Codable, Equatable, Hashable, Sendable {
    case offer(values: [RemovableValue], action: String, title: String, remove: String, keep: String, changed: String)
    case saved(record: String, erase: String? = nil)
    case changed(message: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, values, action, title, remove, keep, changed, record, erase, message
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "offer":
            self = try .offer(values: json.decode([RemovableValue].self, forKey: .values), action: json.decode(String.self, forKey: .action), title: json.decode(String.self, forKey: .title), remove: json.decode(String.self, forKey: .remove), keep: json.decode(String.self, forKey: .keep), changed: json.decode(String.self, forKey: .changed))
        case "saved":
            self = try .saved(record: json.decode(String.self, forKey: .record), erase: json.decodeIfPresent(String.self, forKey: .erase))
        case "changed":
            self = try .changed(message: json.decode(String.self, forKey: .message))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .offer(let values, let action, let title, let remove, let keep, let changed):
            try json.encode("offer", forKey: .kind)
            try json.encode(values, forKey: .values)
            try json.encode(action, forKey: .action)
            try json.encode(title, forKey: .title)
            try json.encode(remove, forKey: .remove)
            try json.encode(keep, forKey: .keep)
            try json.encode(changed, forKey: .changed)
        case .saved(let record, let erase):
            try json.encode("saved", forKey: .kind)
            try json.encode(record, forKey: .record)
            try json.encodeIfPresent(erase, forKey: .erase)
        case .changed(let message):
            try json.encode("changed", forKey: .kind)
            try json.encode(message, forKey: .message)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct TypedEntryResult: Codable, Equatable, Hashable, Sendable {
    let message: String?
    let editJson: String?
    let canSave: Bool
}

extension HealthEngine {

    /// `typedEntryJson`: answers at once; nil from an engine without it.
    func doorTypedEntryJson(ask: String) throws -> String? {
        try optionalCall("typedEntryJson", [ask])
    }

    /// `typedEntryJson`'s answer read as TypedEntryResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readTypedEntryJson(_ text: String) throws -> TypedEntryResult {
        try JSONDecoder().decode(TypedEntryResult.self, from: Data(text.utf8))
    }

    /// `onboardingAnswerJson`: answers at once; nil from an engine without it.
    func doorOnboardingAnswerJson(ask: String) throws -> String? {
        try optionalCall("onboardingAnswerJson", [ask])
    }

    /// `onboardingAnswerJson`'s answer read as OnboardingAnswerResult: a field this build does not know is ignored, an optional one left out is nil.
    static func readOnboardingAnswerJson(_ text: String) throws -> OnboardingAnswerResult {
        try JSONDecoder().decode(OnboardingAnswerResult.self, from: Data(text.utf8))
    }
}
