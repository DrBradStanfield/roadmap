import Foundation

extension HealthEngine {
    func chatContext(recordJSON: String, now: Date, deviceId: String) throws -> String {
        try doorChatContextJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// Live conversations, newest first.
    func chatConversations(historyJSON: String?, now: Date, deviceId: String) throws -> [ChatConversation] {
        try doorChatListJson(historyText: historyJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// One conversation's messages, in reading order.
    func chatMessages(historyJSON: String?, conversationId: String, now: Date, deviceId: String) throws -> [ChatMessage] {
        try doorChatMessagesJson(historyText: historyJSON, conversationId: conversationId, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    func recordChatExchange(historyJSON: String?, exchange: ChatExchange, now: Date, deviceId: String) throws -> ChatRecorded {
        let exchangeJSON = String(decoding: try JSONEncoder().encode(exchange), as: UTF8.self)
        return try doorChatRecordExchangeJson(historyText: historyJSON, exchangeJson: exchangeJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// Deletion leaves a tombstone in the returned file text.
    func deleteChat(historyJSON: String?, conversationId: String, now: Date, deviceId: String) throws -> String {
        try doorChatDeleteJson(historyText: historyJSON, conversationId: conversationId, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// `units` holds the per-test choices. Nothing is written here.
    func chatEdits(recordJSON: String, edits: OpaqueJSON, now: Date, deviceId: String, today: String, units: String) throws -> ChatEditsPreview {
        try doorChatEditsJson(recordJson: recordJSON, editsJson: edits.text, nowIso: now.formatted(Self.iso), deviceId: deviceId, today: today, unitsJson: units)
    }
}

/// Decode the whole envelope, including the fields beside the value.
protocol SettledWhole: Decodable {}

/// Return nil to throw the refusal itself.
protocol DeclaredRefusal: Decodable {
    func thrown(for error: HealthEngine.EngineError) -> (any Error)?
}

/// `saved` is false when the file does not hold the reply. A missing field counts as saved.
extension ChatRecorded {
    var holdsReply: Bool { saved ?? true }
}
