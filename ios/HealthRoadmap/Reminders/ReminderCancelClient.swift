import Foundation

/// Asks Brad's server once to stop the email reminders an erased record had opted into
/// (US-25 AC16c), as the web's erase does: `POST /api/app/v1/reminders-cancel`, signed with
/// App Attest as the chat's requests are. The server empties each token's schedule and keeps
/// the row: the phone cannot prove the address. No retry; a failure changes nothing the
/// person sees, and each email's unsubscribe link still works.
struct ReminderCancelClient: Sendable {
    static let path = "/api/app/v1/reminders-cancel"
    /// The server's cap on tokens per request (app-reminder-cancel.server.ts).
    static let maxTokens = 8

    var attest: AppAttestClient = .shared

    /// One request per `maxTokens` tokens, each sent once. True when every one was accepted.
    @discardableResult
    func send(_ tokens: [String]) async -> Bool {
        var accepted = true
        for start in stride(from: 0, to: tokens.count, by: Self.maxTokens) {
            let batch = Array(tokens[start..<min(start + Self.maxTokens, tokens.count)])
            do {
                let body = try JSONSerialization.data(withJSONObject: ["tokens": batch])
                let (bytes, _) = try await attest.post(Self.path, body: body)
                for try await _ in bytes {} // a count only: read to its end, not kept
            } catch {
                accepted = false
            }
        }
        return accepted
    }
}
