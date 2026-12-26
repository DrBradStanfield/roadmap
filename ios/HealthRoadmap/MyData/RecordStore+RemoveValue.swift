import Foundation

extension RecordStore {
    /// One history row's removal, as its question put it.
    struct Removal: SheetHeld {
        let rowId: String
        let ids: [String]
        let body: String
        let words: Words
        /// The screen the row was read on. Refuse after an erase or record switch.
        let seen: Screen
        var isEmpty: Bool { ids.isEmpty }

        struct Words: Equatable {
            let action, title, remove, keep, changed: String
        }
    }

    struct Removable: Equatable {
        let revision: Int
        let rows: [String: Removal]
    }

    /// Nil when the engine lacks the door or the answer is unknown, so the page offers no Remove.
    func removable(_ row: MyData.Row, in history: MetricHistory?) async -> Removable? {
        guard hold == .readable, let history else { return nil }
        let (revision, seen) = (revision, screen)
        let dates = Dictionary(history.rows.map { ($0.day, DayText.short($0.day)) }) { first, _ in first }
        let answer = try? await engine.removeValue(.offer(choicesJson: seen.choices, metric: row.metric, series: row.series, dates: dates), record: recordJSON, deviceId: deviceId)
        guard case .offer(let values, let action, let title, let remove, let keep, let changed)? = answer?.answer, revision == self.revision else { return nil }
        let words = Removal.Words(action: action, title: title, remove: remove, keep: keep, changed: changed)
        return Removable(revision: revision, rows: Dictionary(values.map {
            ($0.rowId, Removal(rowId: $0.rowId, ids: $0.ids, body: $0.body, words: words, seen: seen))
        }) { first, _ in first })
    }

    func remove(_ removal: Removal) async -> ApplyResult {
        let result = await chain { await self.removeInTurn(removal) }.value
        if result == .saved() { ownSaves += 1 }
        return result
    }

    private func removeInTurn(_ removal: Removal) async -> ApplyResult {
        let changed = ApplyResult.refused(message: removal.words.changed, existingId: nil)
        switch admission(.edit, pinHolds: shows(removal.seen)) {
        case .recordChanged: return changed
        case .unreadable(let problem): return .refused(message: problem.words, existingId: nil)
        case .allowed: break
        }
        let (before, seen) = (recordJSON, removal.seen)
        do {
            let asked = HealthEngine.RemoveValueRequest.remove(ids: removal.ids, target: seen.erase == nil ? "phone" : "cloud", erase: seen.erase ?? "", epoch: seen.epoch ?? 0)
            guard let (answer, order) = try await engine.removeValue(asked, record: before, deviceId: deviceId) else { return changed }
            guard case .saved(let next, let nextErase) = answer else { return changed }
            return try await landSaved(next, erase: nextErase, as: seen, over: before, order: order) ? .saved() : changed
        } catch {
            return ApplyResult(refusal: error)
        }
    }
}
