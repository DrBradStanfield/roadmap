import Foundation

enum LiveAccess: Equatable {
    /// The first check is pending or failed.
    case unknown
    /// Apple would still show the permission sheet.
    case needsAccess
    /// The sheet is no longer due. No read has landed since the check or erase.
    /// This does not promise a read is running.
    case granted
    /// iOS gives the app the same empty result for "Don't Allow" and no Health data.
    case read([LiveMetric: LiveCard])

    enum Event: Equatable {
        /// True means the sheet is due. Nil means the check failed.
        case checked(Bool?)
        /// Check the ticket first. A read from before an erase or disconnect must never land.
        case cardsRead([LiveMetric: LiveCard])
        /// Never report a locked phone or a cancelled read as an empty result.
        case readFailed
        /// "Delete all my data".
        case forgot
    }

    static func launch(_ kept: [LiveMetric: LiveCard]) -> LiveAccess {
        kept.isEmpty ? .unknown : .read(kept)
    }

    static func transition(_ s: LiveAccess, _ e: Event) -> LiveAccess {
        switch (s, e) {
        case (_, .checked(nil)): s
        case (_, .checked(true)): .needsAccess
        case (.unknown, .checked(false)), (.needsAccess, .checked(false)): .granted
        case (.granted, .checked(false)), (.read, .checked(false)): s
        case (.granted, .cardsRead(let cards)), (.read, .cardsRead(let cards)): .read(cards)
        // Never draw cards whose access was withdrawn.
        case (.unknown, .cardsRead), (.needsAccess, .cardsRead): s
        case (_, .readFailed): s
        case (.read, .forgot): .granted
        case (_, .forgot): s
        }
    }

    var cards: [LiveMetric: LiveCard] {
        if case .read(let cards) = self { cards } else { [:] }
    }
}
