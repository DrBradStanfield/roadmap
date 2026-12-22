import Foundation

extension CloudSync {
    /// After an erase made here: the email reminders stop first (US-11 AC4c), then the person's own
    /// apple-health.json is emptied (US-81 AC6), its warning joined to the erase's. An erase the cloud has not taken
    /// yet owes the emptying, on a phone that has saved days. The tokens are spent here, so DataEraser sends no
    /// second cancel.
    func emptyHealthDays(after erased: HealthEngine.CloudErase) async -> HealthEngine.CloudErase {
        let savedDays = healthDays.zones != nil
        guard erased.success || (erased.erased && savedDays) else { return erased }
        var answer = erased
        if let tokens = answer.cancel, !tokens.isEmpty {
            await cancelReminders(tokens)
            answer.cancel = nil
        }
        let warning = erased.success ? await emptyHealthDaysNow() : nil
        if let account = store.recordSource {
            if warning == "" {
                healthDays.emptied(account, at: store.cloudErase)
            } else if savedDays {
                healthDays.owe(account, epoch: erased.view?.eraseEpoch ?? store.screen.epoch ?? 0)
            }
        }
        if let warning, !warning.isEmpty {
            answer.warning = [answer.warning, warning].compactMap { $0 }.joined(separator: " ")
        }
        // It may have landed while the cancel was sent.
        if !erased.success { Task { await payHealthDaysErase() } }
        return answer
    }

    /// Empties the file an earlier erase owes, once that erase is in the open cloud. A failure leaves it owed.
    func payHealthDaysErase() async {
        guard recordOpen, let account = store.recordSource, let owed = healthDays.owes(account),
              let erase = store.cloudErase, await eraseHeld() == .notHeld,
              store.recordSource == account, store.cloudErase == erase, let epoch = store.screen.epoch, epoch >= owed,
              await emptyHealthDaysNow().isEmpty else { return }
        healthDays.emptied(account, at: erase)
    }

    /// The door's warning; no answer is never a clean one.
    private func emptyHealthDaysNow() async -> String {
        if case .erased(let warning)? = try? await engine.healthDays(.erase) { warning } else { HealthDaysText.eraseUnreached }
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
