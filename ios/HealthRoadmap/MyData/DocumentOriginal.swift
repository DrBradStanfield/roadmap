import Foundation

enum DocumentOriginal: Equatable {
    case idle
    case opening
    /// The notice shown in an alert until dismissed.
    case failed(String)
    /// Temporary copy shown in Quick Look.
    case showing(URL)

    enum Event: Equatable {
        case open
        case opened(URL)
        case missing(String)
        /// The page disappeared during the read.
        case cancelled
        /// Quick Look closed.
        case closed
        /// The notice's alert was dismissed.
        case dismissed
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        // Quick Look covers the open button.
        case (.opening, .open), (.showing, .open): state
        case (_, .open): .opening
        case (.opening, .opened(let url)): .showing(url)
        case (.opening, .missing(let words)): .failed(words)
        case (.opening, .cancelled), (.showing, .closed), (.failed, .dismissed): .idle
        default: state
        }
    }

    /// Temporary copies must stay during a read or while Quick Look is open.
    var keepsCopies: Bool {
        switch self {
        case .opening, .showing: true
        case .idle, .failed: false
        }
    }
}
