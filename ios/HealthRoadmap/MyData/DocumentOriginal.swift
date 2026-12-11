import Foundation

/// "View original file" on a document's page (US-14 AC9): health-core's `originalTransition`
/// (document-original.ts), ported. DocumentOriginalTableTests replays its table
/// (__fixtures__/document-original-cases.json). The phone shows the original in Quick Look over
/// the page and its notice in an alert, so it has one state the web has not (`showing`), three
/// events (`cancelled`, `closed`, `dismissed`), and an open read ends in `showing`, where the
/// web's ends in `idle`. The page holds no delete, so `deleteTransition` has no port.
enum DocumentOriginal: Equatable {
    case idle
    case opening
    /// The notice, in an alert until it is dismissed.
    case failed(String)
    /// The original's temporary copy, in Quick Look until it closes (phone only).
    case showing(URL)

    enum Event: Equatable {
        case open
        case opened(URL)
        case missing(String)
        /// The page went during the read (phone only).
        case cancelled
        /// Quick Look closed (phone only).
        case closed
        /// The notice's alert was dismissed (phone only).
        case dismissed
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        // Quick Look covers the button, so an open while it shows changes nothing.
        case (.opening, .open), (.showing, .open): state
        case (_, .open): .opening
        case (.opening, .opened(let url)): .showing(url)
        case (.opening, .missing(let words)): .failed(words)
        case (.opening, .cancelled), (.showing, .closed), (.failed, .dismissed): .idle
        default: state
        }
    }

    /// A read under way or a copy in Quick Look: the page's copies must stay (review R2).
    var keepsCopies: Bool {
        switch self {
        case .opening, .showing: true
        case .idle, .failed: false
        }
    }
}
