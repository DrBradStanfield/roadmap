import Foundation

extension CloudSync {
    /// After an erase that reached the cloud: the email reminders stop first (US-11 AC4c), then the person's own
    /// apple-health.json is emptied (US-81 AC6), its warning joined to the erase's. The tokens are spent here, so
    /// DataEraser sends no second cancel.
    func emptyHealthDays(after erased: HealthEngine.CloudErase) async -> HealthEngine.CloudErase {
        guard erased.success else { return erased }
        var answer = erased
        if let tokens = answer.cancel, !tokens.isEmpty {
            await cancelReminders(tokens)
            answer.cancel = nil
        }
        if case .erased(let warning)? = try? await engine.healthDays(.erase), !warning.isEmpty {
            answer.warning = [answer.warning, warning].compactMap { $0 }.joined(separator: " ")
        }
        return answer
    }

    /// Sent once, in a background task; a server that hangs holds the erase no longer than `cancelBound`.
    private func cancelReminders(_ tokens: [String]) async {
        let (client, task) = (emailReminders, BackgroundTask(name: "Stop email reminders"))
        let (settled, settle) = AsyncStream<Never>.makeStream()
        Task {
            await client.send(tokens)
            task.end()
            settle.finish()
        }
        Task {
            try? await Task.sleep(for: Self.cancelBound)
            settle.finish()
        }
        for await _ in settled {}
    }

    private static let cancelBound: Duration = .seconds(5)
}
