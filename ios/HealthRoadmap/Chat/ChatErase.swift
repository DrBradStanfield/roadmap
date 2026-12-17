import Foundation

/// What an erase made on another device asks of the phone's saved conversations (US-25 AC79).
/// The chat file remembers the record it was last counted at, by source and eraseEpoch, as the
/// new-user questions do (`Cover.erasedElsewhere`). The source is the store's `recordSource`:
/// "phone", or the provider and account a cloud record was drawn under, so another account on
/// the same provider is a new source. The web's chat lives beside its record and its erase writes
/// it (US-11 AC2h); the phone's lives only here, so a higher epoch on the same record is the erase reaching it.
enum ChatErase: Equatable {
    /// The same record, erased since: the saved conversations go, then the new count is kept.
    case erase
    /// A record not yet counted (a first launch, a connect, a switch): its count is kept, nothing goes.
    case take
    /// Nothing to do: no record open, or no erase since the count.
    case none

    /// The count the chat file was last taken at.
    struct Count: Codable, Equatable, Sendable {
        let source: String
        let epoch: Int
    }

    /// `open`: the source's own record is drawn (ShownRecord.open); `epoch` nil while none is.
    /// `copiedFrom`: the provider a Disconnect copied the phone's record down from (CloudConnection
    /// `.phone(copiedFrom:)`); that copy is still the counted cloud record, so an erase it brought
    /// down erases, and its count is then kept under the phone's source (S71's rule for the questions).
    /// Counts from other records never compare; a lower epoch is another record, taken.
    static func due(source: String, copiedFrom: String?, epoch: Int?, counted: Count?, open: Bool) -> ChatErase {
        guard open, let epoch else { return .none }
        guard let counted, epoch >= counted.epoch else { return .take }
        if counted.source == source { return epoch > counted.epoch ? .erase : .none }
        let copied = copiedFrom.map { counted.source == $0 || counted.source.hasPrefix($0 + ":") } ?? false
        return copied && epoch > counted.epoch ? .erase : .take
    }
}
