import Foundation

extension ChatConversation: Identifiable {}
extension ChatMessage: Identifiable {}

struct ChatExchange: Encodable, Sendable {
    let conversationId: String
    let isNew: Bool
    let userText: String
    let assistantText: String
    let isFallback: Bool
}

enum ChatStreamEvent: Equatable, Sendable {
    case status(String)
    case text(String)
    case sources([String])
    /// The whole answer replaces what streamed. `edits` carries the server's `proposedEdits`.
    case done(content: String?, isFallback: Bool, error: String?, edits: OpaqueJSON? = nil)
    /// The phone shows “Thinking…” alone. Drop the model's draft notes.
    case thinking
    /// A line this app does not use.
    case other

    static func parse(_ line: String) -> ChatStreamEvent? {
        // With CHAT_STREAMING=false the server sends one reply with `success` and no `type`.
        guard let data = line.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = object["type"] as? String ?? (object["success"] != nil ? "done" : nil)
        else { return nil }
        switch type {
        case "status": return .status(object["text"] as? String ?? "")
        case "text": return .text(object["text"] as? String ?? "")
        case "thinking": return .thinking
        case "sources": return .sources((object["titles"] as? [Any] ?? []).compactMap { $0 as? String })
        case "done":
            let success = object["success"] as? Bool ?? false
            return .done(
                content: success ? object["content"] as? String : nil,
                isFallback: object["isFallback"] as? Bool ?? false,
                error: success ? nil : (object["error"] as? String ?? "The answer could not be finished."),
                edits: success ? OpaqueJSON.list(object["proposedEdits"]) : nil
            )
        default: return .other
        }
    }
}

/// The engine alone interprets chat proposals and Undo edits.
/// Swift must pass their values through unchanged.
indirect enum OpaqueJSON: Codable, Equatable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([OpaqueJSON]), object([String: OpaqueJSON])

    static func list(_ value: Any?) -> OpaqueJSON? {
        guard let items = value as? [Any], !items.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: items) else { return nil }
        return try? JSONDecoder().decode(OpaqueJSON.self, from: data)
    }

    var text: String { String(decoding: (try? JSONEncoder().encode(self)) ?? Data("null".utf8), as: UTF8.self) }

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let flag = try? value.decode(Bool.self) { self = .bool(flag) }
        else if let number = try? value.decode(Double.self) { self = .number(number) }
        else if let string = try? value.decode(String.self) { self = .string(string) }
        else if let items = try? value.decode([OpaqueJSON].self) { self = .array(items) }
        else { self = .object(try value.decode([String: OpaqueJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .null: try value.encodeNil()
        case .bool(let flag): try value.encode(flag)
        case .number(let number): try value.encode(number)
        case .string(let string): try value.encode(string)
        case .array(let items): try value.encode(items)
        case .object(let fields): try value.encode(fields)
        }
    }
}

/// Medication edits are written at once with Undo. The rest wait for Save.
/// Each line is in the person's units.
extension ChatEditsPreview {
    typealias Line = ChatEditLine
    typealias Medications = ChatEditMedications
    typealias Review = ChatEditReview
}
