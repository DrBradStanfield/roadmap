import Foundation

/// Moving a saved blood test to another day (US-04 AC11), through the engine's optional door
/// `moveTestJson`. Reads ask about the record on screen; the move runs in the record's turn (`chain`),
/// on the record held then, behind the one write rule every edit asks (`admission`),
/// and lands as the other edits land: on the phone written and drawn (`commitPhoneDocument`), in the
/// cloud drawn from the session's stamped record (`showSavedRecord`). A move writes lab rows only, so
/// Apple Health gets nothing new (device-export.ts writes weight, waist and blood pressure).
extension RecordStore {
    /// The rows that can move, for the record revision they were read at, and the action's words.
    struct MoveEligible: Equatable {
        let revision: Int
        let ids: Set<String>
        let title: String
    }

    /// What a move's preview and write are asked on: the day picked and the screen the preview was read for.
    struct MoveAsk: Equatable {
        let from: String
        let to: String
        let revision: Int
        let shown: Screen
    }

    /// The active blood test rows the door offers to move; nil from an engine without the door, an answer
    /// this build does not know, or a record that cannot be read: then no action shows.
    func moveEligible() async -> MoveEligible? {
        guard hold == .readable else { return nil }
        let revision = revision
        let answer = try? await engine.moveTest(request(.eligible, on: screen))
        guard case .eligible(let ids, let title)? = answer?.answer, revision == self.revision else { return nil }
        return MoveEligible(revision: revision, ids: Set(ids), title: title)
    }

    /// The preview for `ask`: the door's own answer (a preview, a refusal in its words, or `changed`),
    /// read on the record now shown; nil when it cannot be read or the record moved on while it was.
    /// Writes nothing.
    func movePreview(_ ask: MoveAsk) async -> MoveTestAnswer? {
        guard hold == .readable, ask.revision == revision else { return nil }
        var request = request(.preview, on: ask.shown)
        (request.from, request.to) = (ask.from, ask.to)
        let answer = try? await engine.moveTest(request)
        guard ask.revision == revision, let answer = answer?.answer else { return nil }
        if case .unknown = answer { return nil }
        return answer
    }

    /// Moves the test the preview showed, in the record's turn. `seen`: the screen the sheet opened on,
    /// refused once an erase or a switch of record has replaced it. Only the door's own refusal keeps
    /// its words; any other failure is the web's save-failure sentence, never the engine's diagnostic.
    func moveTest(_ ask: MoveAsk, rows: [String], keep: [String: MoveTestFlow.Keep], as seen: Screen) async -> MoveTestFlow.Landing {
        let landing = await chain { await self.moveInTurn(ask, rows: rows, keep: keep, as: seen) }.value
        if landing == .ok { ownSaves += 1 }
        return landing
    }

    private func moveInTurn(_ ask: MoveAsk, rows: [String], keep: [String: MoveTestFlow.Keep], as seen: Screen) async -> MoveTestFlow.Landing {
        // The rule every edit asks (`admission`): the record the sheet opened on, drawn and readable.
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
                if let erase = seen.erase {
                    // The session took it; the screen follows unless it has moved on to another record.
                    guard cloudErase == erase, let nextErase else { return .ok }
                    await showSavedRecord(next, erase: nextErase, order: order)
                } else {
                    guard try await commitPhoneDocument(next, over: before) else { return .failed(.error) }
                }
                return .ok
            case .changed(let message): return .changed(message: message)
            case .invalid(let reason, let message): return .failed(.invalid(reason: reason, message: message))
            case .eligible, .preview, .unknown: return .failed(.error)
            }
        } catch {
            return .failed(.error)
        }
    }

    private func request(_ kind: HealthEngine.MoveTestRequest.Kind, on shown: Screen) -> HealthEngine.MoveTestRequest {
        HealthEngine.MoveTestRequest(kind: kind, record: recordJSON, deviceId: deviceId, now: Date.now.formatted(HealthEngine.iso),
                                     choicesJson: shown.choices, units: shown.units, lpaUnit: shown.lpaUnit)
    }
}
