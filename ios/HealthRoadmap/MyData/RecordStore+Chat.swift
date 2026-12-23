import Foundation

extension RecordStore {
    struct ChatEditsTaken: Sendable {
        let preview: ChatEditsPreview
        /// Nil when the medication part is absent or refused in the preview.
        let medications: ApplyResult?
        /// The medication part changed the record.
        let changed: Bool
        /// The record the banners were made on.
        let mark: Mark
    }

    /// `moved` means the record was erased since the question was asked.
    /// Write and show nothing for `moved` or `unreadable`.
    enum ChatEditsOutcome: Sendable {
        case taken(ChatEditsTaken)
        case moved
        case unreadable
    }

    func takeChatEdits(_ edits: OpaqueJSON, today: String, asked: Mark) async -> ChatEditsOutcome {
        let outcome = await chain { () -> ChatEditsOutcome in
            guard asked.holds(at: self.mark) else { return .moved }
            guard let preview = try? await self.engine.chatEdits(recordJSON: self.recordJSON, edits: edits, now: .now, deviceId: self.deviceId, today: today, units: self.unitChoices.json)
            else { return .unreadable }
            // Save the medication part even when there is no Undo.
            guard let meds = preview.medications, meds.refusal == nil else {
                return .taken(ChatEditsTaken(preview: preview, medications: nil, changed: false, mark: self.mark))
            }
            let before = self.recordJSON
            let result = await self.applyInTurn(.chatEdits(part: .medications, edits: edits, today: today), as: self.screen)
            return .taken(ChatEditsTaken(preview: preview, medications: result, changed: self.recordJSON != before, mark: self.mark))
        }.value
        if case .taken(let taken) = outcome, taken.changed { ownSaves += 1 }
        return outcome
    }

    /// A phone erase leaves `cloudErase` nil, so `applyInTurn` alone cannot see it.
    /// Refuse Save or Undo if the record was erased since `mark`.
    func applyChatEdit(_ edit: RecordEdit, on mark: Mark) async -> (result: ApplyResult, changed: Bool) {
        let answer = await chain { () -> (ApplyResult, Bool) in
            guard mark.holds(at: self.mark) else {
                return (.refused(message: "Your data was deleted since the chat suggested this, so it was not saved.", existingId: nil), false)
            }
            let before = self.recordJSON
            return (await self.applyInTurn(edit, as: self.screen), self.recordJSON != before)
        }.value
        if answer.1 { ownSaves += 1 }
        return answer
    }
}
