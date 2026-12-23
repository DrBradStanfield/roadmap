import Foundation

/// The server empties each token's schedule but keeps the row.
/// The phone cannot prove the address.
struct ReminderCancelClient: Sendable {
    static let path = "/api/app/v1/reminders-cancel"
    /// The server's cap on tokens per request.
    static let maxTokens = 8

    var attest: AppAttestClient = .shared

    @discardableResult
    func send(_ tokens: [String]) async -> Bool {
        var accepted = true
        for start in stride(from: 0, to: tokens.count, by: Self.maxTokens) {
            let batch = Array(tokens[start..<min(start + Self.maxTokens, tokens.count)])
            do {
                let body = try JSONSerialization.data(withJSONObject: ["tokens": batch])
                let (bytes, _) = try await attest.post(Self.path, body: body)
                for try await _ in bytes {}
            } catch {
                accepted = false
            }
        }
        return accepted
    }
}
