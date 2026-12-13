import Foundation

/// The eraseEpoch of the record the store has landed, kept apart from its drawing (leads H113, H130):
/// a record held with no drawing still answers it. RecordStore sets `landedEpoch` only through
/// `landed`, in `land` and `redraw`; `mark`, `screen` and `readable` read it (US-25 AC11g, AC71).
enum LandedErase {
    /// The epoch landed, in order: the drawing's; else the one the caller was told (a cloud view's);
    /// else the one already held, when the record landed on the same cloud erase identity. The identity
    /// is the engine's `[eraseEpoch, erasedAt]` of the record itself, so the same identity means the same
    /// epoch. The phone's file has no identity, so the caller never counts nil == nil as the same erase.
    nonisolated static func landed(_ old: Int?, drawn: Int?, told: Int?, sameErase: Bool) -> Int? {
        drawn ?? told ?? (sameErase ? old : nil)
    }
}
