import Foundation

extension RecordStore {
    /// An erase here or by sync moves the cloud erase ID, eraseEpoch or local erase count.
    /// Work from before the erase must write nothing.
    struct Mark: Equatable, Sendable {
        let erase: String?
        let epoch: Int?
        let erasures: Int

        /// A cloud connect or disconnect alone is not an erase.
        /// A change to or from an unknown epoch still invalidates the mark.
        func holds(at now: Mark) -> Bool {
            epoch == now.epoch && erasures == now.erasures && (erase == nil || now.erase == nil || erase == now.erase)
        }

        /// Only a change known on both sides proves an erase.
        /// A failed draw lands nothing, so it ends no reminders.
        func erased(by now: Mark) -> Bool {
            erasures != now.erasures || (epoch != nil && now.epoch != nil && epoch != now.epoch) || (erase != nil && now.erase != nil && erase != now.erase)
        }
    }

    /// The epoch is the landed record's, even when held undrawn.
    var mark: Mark { Mark(erase: cloudErase, epoch: landedEpoch, erasures: erasures) }

    /// Use the mark the Apple Health batch was read on. Nil means nothing was saved.
    /// Unlike chat, the batch also requires the same cloud or phone source at save time.
    func applyNow(_ edit: RecordEdit, on mark: Mark, summary: HealthRecordsImport.Summary? = nil) async -> ApplyResult? {
        await chain { () -> ApplyResult? in
            let now = self.mark
            guard mark.holds(at: now), (mark.erase == nil) == (now.erase == nil) else { return nil }
            guard let summary else { return await self.applyInTurn(edit, as: self.screen) }
            // A tap can lose its connection generation while queued behind another save.
            guard summary.isCurrent else { return nil }
            let revision = self.revision
            let result = await self.applyInTurn(edit, as: self.screen)
            if summary.isCurrent, case .saved = result { summary.saved(revision: revision) }
            return result
        }.value
    }

    /// A sheet opened on the phone must refuse a save after a local erase,
    /// even when both cloud erase IDs are nil.
    func shows(_ seen: Screen) -> Bool { seen.erase == cloudErase && seen.mark.holds(at: mark) }

    var pinStillShown: Bool { pinned.map(shows) ?? true }

    var recordSource: String? { source.recordSource }
}

extension RecordStore.Screen {
    var mark: RecordStore.Mark { RecordStore.Mark(erase: erase, epoch: epoch, erasures: erasures) }
}
