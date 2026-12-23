import Foundation

enum ChatErase: Equatable {
    /// Delete saved conversations, then store the new count.
    case erase
    /// Store the count without erasing.
    case take
    case none

    /// Last seen record source ("phone" or provider and account) and erase epoch.
    struct Count: Codable, Equatable, Sendable {
        let source: String
        let epoch: Int
    }

    /// `open` means the source's own record is loaded. Pass nil for `epoch` while none is.
    /// `copiedFrom` is the provider the phone copied the record from on disconnect.
    static func due(source: String, copiedFrom: String?, epoch: Int?, counted: Count?, open: Bool) -> ChatErase {
        guard open, let epoch else { return .none }
        // A lower epoch means another record. Only a higher epoch on the same
        // record or its disconnect copy erases saved conversations.
        guard let counted, epoch >= counted.epoch else { return .take }
        if counted.source == source { return epoch > counted.epoch ? .erase : .none }
        // After disconnect, keep the copied record's count under the phone's source.
        let copied = copiedFrom.map { counted.source == $0 || counted.source.hasPrefix($0 + ":") } ?? false
        return copied && epoch > counted.epoch ? .erase : .take
    }
}
