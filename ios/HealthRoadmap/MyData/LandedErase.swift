import Foundation

/// Keep the record’s eraseEpoch even when it has no drawing.
enum LandedErase {
    /// An erase the phone's file brought in as this cloud session closed.
    struct OnPhone: Hashable {
        let erase: String
        let session: Int
    }

    /// sameErase requires matching cloud identities `[eraseEpoch, erasedAt]`.
    /// The phone's file has no identity. Never count nil == nil as the same erase.
    nonisolated static func landed(_ old: Int?, drawn: Int?, told: Int?, sameErase: Bool) -> Int? {
        drawn ?? told ?? (sameErase ? old : nil)
    }
}
