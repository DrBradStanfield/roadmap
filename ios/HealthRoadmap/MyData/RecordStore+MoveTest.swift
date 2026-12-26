import Foundation

/// A move writes lab rows only. Apple Health gets nothing new.
extension RecordStore {
    struct MoveEligible: Equatable {
        let revision: Int
        let ids: Set<String>
        let title: String
    }

    /// `shown` is the screen the preview was read for.
    struct MoveAsk: Equatable {
        let from: String
        let to: String
        let revision: Int
        let shown: Screen
    }

    /// Show no action if the engine lacks the door or the answer is unknown.
    func moveEligible() async -> MoveEligible? {
        guard hold == .readable else { return nil }
        let revision = revision
        let answer = try? await engine.moveTest(request(.eligible, on: screen))
        guard case .eligible(let ids, let title)? = answer?.answer, revision == self.revision else { return nil }
        return MoveEligible(revision: revision, ids: Set(ids), title: title)
    }

    /// A preview writes nothing. Discard it if the record moves on.
    func movePreview(_ ask: MoveAsk) async -> MoveTestAnswer? {
        guard hold == .readable, ask.revision == revision else { return nil }
        var request = request(.preview, on: ask.shown)
        (request.from, request.to) = (ask.from, ask.to)
        let answer = try? await engine.moveTest(request)
        guard ask.revision == revision, let answer = answer?.answer else { return nil }
        if case .unknown = answer { return nil }
        return answer
    }

    /// `seen` is the screen the sheet opened on. Refuse after an erase or record switch.
    /// Never show the engine's diagnostic.
    func moveTest(_ ask: MoveAsk, rows: [String], keep: [String: MoveTestFlow.Keep], as seen: Screen) async -> MoveTestFlow.Landing {
        let landing = await chain { await self.moveInTurn(ask, rows: rows, keep: keep, as: seen) }.value
        if landing == .ok { ownSaves += 1 }
        return landing
    }

    private func moveInTurn(_ ask: MoveAsk, rows: [String], keep: [String: MoveTestFlow.Keep], as seen: Screen) async -> MoveTestFlow.Landing {
        guard admission(.edit, pinHolds: shows(seen)) == .allowed else { return .failed(.error) }
        let before = recordJSON
        var request = request(.move, on: ask.shown)
        (request.from, request.to, request.expectedIds) = (ask.from, ask.to, rows)
        request.keep = keep.mapValues(\.rawValue)
        (request.target, request.erase, request.epoch) = (seen.erase == nil ? "phone" : "cloud", seen.erase ?? "", seen.epoch ?? 0)
        do {
            guard let (answer, order) = try await engine.moveTest(request) else { return .failed(.error) }
            switch answer {
            case .saved(let next, let nextErase):
                return try await landSaved(next, erase: nextErase, as: seen, over: before, order: order) ? .ok : .failed(.error)
            case .changed(let message): return .changed(message: message)
            case .invalid(let reason, let message): return .failed(.invalid(reason: reason, message: message))
            case .eligible, .preview, .unknown: return .failed(.error)
            }
        } catch {
            return .failed(.error)
        }
    }

    /// The caller holds the store's turn. False when the phone's record moved on, so nothing was written.
    func landSaved(_ next: String, erase nextErase: String?, as seen: Screen, over before: String, order: Int) async throws -> Bool {
        guard let erase = seen.erase else { return try await commitPhoneDocument(next, over: before) }
        // The session took the save. Do not update a different record's screen.
        if cloudErase == erase, let nextErase { await showSavedRecord(next, erase: nextErase, order: order) }
        return true
    }

    private func request(_ kind: HealthEngine.MoveTestRequest.Kind, on shown: Screen) -> HealthEngine.MoveTestRequest {
        HealthEngine.MoveTestRequest(kind: kind, record: recordJSON, deviceId: deviceId, now: Date.now.formatted(HealthEngine.iso),
                                     choicesJson: shown.choices, units: shown.units, lpaUnit: shown.lpaUnit)
    }
}
