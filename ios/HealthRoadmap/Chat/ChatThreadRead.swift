import Foundation

/// Change only through `transition`.
/// Each read names the attempt it began under, so a late answer from an older one changes nothing.
enum ChatThreadRead: Equatable {
    case ready(attempt: Int)
    case loading(id: String, attempt: Int)
    case failed(id: String, attempt: Int)

    enum Event: Equatable {
        case open(id: String)
        case loaded(attempt: Int)
        /// The file is there but the conversation could not be read.
        case unreadable(attempt: Int)
        /// New chat or erase drops any read under way.
        case leave
    }

    var attempt: Int {
        switch self {
        case .ready(let attempt), .loading(_, let attempt), .failed(_, let attempt): attempt
        }
    }

    /// Never send a question without that conversation's turns, even after a failed read.
    var canAsk: Bool { if case .ready = self { true } else { false } }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (_, .open(let id)): .loading(id: id, attempt: state.attempt + 1)
        case (_, .leave): .ready(attempt: state.attempt + 1)
        case (.loading(_, let attempt), .loaded(let answered)) where answered == attempt: .ready(attempt: attempt)
        case (.loading(let id, let attempt), .unreadable(let answered)) where answered == attempt: .failed(id: id, attempt: attempt)
        case (_, .loaded), (_, .unreadable): state
        }
    }
}
