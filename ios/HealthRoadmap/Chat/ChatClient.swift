import Foundation

struct ChatClient: Sendable {
    struct Turn: Encodable, Sendable {
        let role: String
        let content: String
    }

    var attest: AppAttestClient = .shared

    static let maxContextBytes = 512 * 1024

    static let contextKeys: Set<String> = [
        "heightCm", "weightKg", "waistCm", "sex", "birthYear", "birthMonth",
        "hba1c", "ldlC", "totalCholesterol", "hdlC", "triglycerides", "apoB", "creatinine", "psa", "lpa",
        "systolicBp", "diastolicBp", "labEgfr", "labEgfrDate", "labEgfrOutdated", "limits", "unitSystem", "alcohol",
        "medications", "screenings", "measurementHistory",
    ]

    struct ContextRefused: LocalizedError {
        var errorDescription: String? { "Your record could not be prepared for the chat." }
    }

    static func body(message: String, conversationId: String, history: [Turn], contextJSON: String) throws -> Data {
        // The engine can update over the air. Only allowlisted top-level keys
        // from chatContextOf may leave the phone in the chat context.
        guard contextJSON.utf8.count <= maxContextBytes,
              let whole = try JSONSerialization.jsonObject(with: Data(contextJSON.utf8)) as? [String: Any],
              whole["unitSystem"] is String
        else { throw ContextRefused() }
        let context = whole.filter { contextKeys.contains($0.key) }
        let turns = history.suffix(ChatLimits.maxHistoryMessages).map { ["role": $0.role, "content": $0.content] }
        return try JSONSerialization.data(withJSONObject: [
            "message": message,
            "conversationId": conversationId,
            "history": turns,
            "guestInputs": context,
            "stream": true,
            // Tells the server this app applies form edits, so it offers edit tools.
            "edits": 1,
        ])
    }

    func ask(body: Data) -> AsyncThrowingStream<ChatStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, _) = try await attest.post("/api/app/v1/chat", body: body)
                    for try await line in bytes.lines {
                        guard let event = ChatStreamEvent.parse(line) else { continue }
                        continuation.yield(event)
                        if case .done = event { break }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
