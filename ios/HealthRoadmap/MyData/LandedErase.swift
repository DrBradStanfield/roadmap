import Foundation

/// The erase of the record the store has landed, kept apart from its drawing (leads H113, H130):
/// a record held with no drawing still answers the eraseEpoch it is at. RecordStore sets it only in
/// `land` and `redraw`; `mark`, `screen` and `readable` read its epoch (US-25 AC11g, US-72 AC10).
enum LandedErase: Equatable {
    /// Nothing landed, or the record cannot be read.
    case none
    /// Landed at a known eraseEpoch. `erase`: the cloud erase identity it came with; nil on the phone's file.
    case at(erase: String?, epoch: Int)
    /// Landed with no drawing and told no epoch, at another erase than the one held before.
    case unknown(erase: String?)

    enum Event: Equatable {
        /// A record landed. `drawn`: its drawing's eraseEpoch; `told`: the epoch its caller was told (a cloud view's).
        case shown(erase: String?, drawn: Int?, told: Int?)
        /// No record, or one with a problem.
        case unreadable
        /// The record held was drawn again; its drawing's eraseEpoch.
        case redrawn(epoch: Int?)
    }

    var epoch: Int? { if case .at(_, let epoch) = self { epoch } else { nil } }

    /// Where the epoch comes from, in order: the drawing, then the epoch the caller was told, then the
    /// epoch already held when the landed erase identity is the same one. The identity is the engine's
    /// `[eraseEpoch, erasedAt]` of the record itself, so an equal identity means an equal epoch. Only a
    /// cloud identity carries over: the phone's file has none, and nil never matches nil.
    static func transition(_ state: LandedErase, _ event: Event) -> LandedErase {
        switch (state, event) {
        case (_, .shown(let erase, let epoch?, _)), (_, .shown(let erase, nil, let epoch?)): .at(erase: erase, epoch: epoch)
        case (.at(let held?, let epoch), .shown(let erase?, nil, nil)) where held == erase: .at(erase: erase, epoch: epoch)
        case (_, .shown(let erase, nil, nil)): .unknown(erase: erase)
        case (_, .unreadable): .none
        case (.at(let erase, _), .redrawn(let epoch?)), (.unknown(let erase), .redrawn(let epoch?)): .at(erase: erase, epoch: epoch)
        case (_, .redrawn(nil)), (.none, .redrawn): state
        }
    }
}
