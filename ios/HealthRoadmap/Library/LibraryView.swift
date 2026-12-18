import SwiftUI

/// The library's shared parts, kept for the question cards (US-77): the unavailable view, the load state and the
/// presence count Clarity reads.

/// Why a library list or page is not shown: the engine could not give it.
struct LibraryUnavailable: View {
    var body: some View {
        ContentUnavailableView("The library could not be opened", systemImage: "books.vertical")
    }
}

/// A library read: waiting, read, or not readable. Changed only by setting it from the engine's answer.
enum LibraryLoad<Value: Equatable>: Equatable {
    case loading, loaded(Value), failed

    /// The answer as a load: nil, from a throw or a page the library does not hold, is failed.
    init(_ value: Value?) { self = value.map(Self.loaded) ?? .failed }
}

/// How many library pages are on screen, from any tab: while one is, Clarity's screen name is
/// "Library", one fixed name for every page (US-77; no page id ever leaves the app).
@MainActor @Observable
final class LibraryPresence {
    var pagesOpen = 0
}
