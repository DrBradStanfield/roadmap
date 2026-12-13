import Foundation

/// The engine doors chat and lab upload use (US-52; ios/engine/app-doors.ts).
/// Each is health-core's own function, run in JavaScriptCore like the plan.
extension HealthEngine {
    /// What the chat sends with a question: the web widget's `chatContextOf`, built from the record.
    func chatContext(recordJSON: String, now: Date, deviceId: String) throws -> String {
        try doorChatContextJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// The live conversations in `chat-history.json`, newest first.
    func chatConversations(historyJSON: String?, now: Date, deviceId: String) throws -> [ChatConversation] {
        try doorChatListJson(historyText: historyJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// One conversation's messages, in reading order.
    func chatMessages(historyJSON: String?, conversationId: String, now: Date, deviceId: String) throws -> [ChatMessage] {
        try doorChatMessagesJson(historyText: historyJSON, conversationId: conversationId, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// Records one question and answer by the web's rule (title, cap, tombstones). Returns the new file's text
    /// and whether it holds the reply.
    func recordChatExchange(historyJSON: String?, exchange: ChatExchange, now: Date, deviceId: String) throws -> ChatRecorded {
        let exchangeJSON = String(decoding: try JSONEncoder().encode(exchange), as: UTF8.self)
        return try doorChatRecordExchangeJson(historyText: historyJSON, exchangeJson: exchangeJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// Deletes a conversation (a tombstone, as on the web). Returns the new file's text.
    func deleteChat(historyJSON: String?, conversationId: String, now: Date, deviceId: String) throws -> String {
        try doorChatDeleteJson(historyText: historyJSON, conversationId: conversationId, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// What a chat reply's edits come to against `recordJSON` (US-67): the engine parses
    /// the server's proposals, converts each from its stated unit and words the lines in
    /// `units` (the per-test choices). Nothing is written here.
    func chatEdits(recordJSON: String, edits: OpaqueJSON, now: Date, deviceId: String, today: String, units: String) throws -> ChatEditsPreview {
        try doorChatEditsJson(recordJson: recordJSON, editsJson: edits.text, nowIso: now.formatted(Self.iso), deviceId: deviceId, today: today, unitsJson: units)
    }
}

/// A settle door's answer read from the whole envelope (HealthEngine.settled): its value and the fields beside it.
/// The generator adds the conformance for an answer declared `wire: 'whole'` (contract-reader-answers.ts).
protocol SettledWhole: Decodable {}

/// Fields a door declares beside its refusal (contract.ts `refusal`), passed by its generated method only.
/// `thrown`: what to throw in place of `error`, or nil to throw the refusal itself.
protocol DeclaredRefusal: Decodable {
    func thrown(for error: HealthEngine.EngineError) -> (any Error)?
}

/// chatRecordExchangeJson's answer: the file's text, and `saved` (US-15 AC108), false when the file does not
/// hold the reply. An engine before it sends no saved, read as saved, as before.
extension ChatRecorded {
    var holdsReply: Bool { saved ?? true }
}
