import SwiftUI

/// The library's shared parts, kept for the question cards (US-77): a group's heading style, the unavailable view,
/// the load state, the page route and the presence count Clarity reads.

/// A group's heading, in the app's section style: a symbol in its tint, then the title.
struct LibraryGroupStyle {
    let name: String

    init(_ name: String) { self.name = name }

    var title: SectionTitle {
        switch name {
        case "Heart and metabolism": SectionTitle(title: name, symbol: "heart.fill", tint: .red)
        case "Everyday": SectionTitle(title: name, symbol: "leaf.fill", tint: .green)
        case LibraryIndex.screening: .screening(name)
        case "Getting care": SectionTitle(title: name, symbol: "cross.case.fill", tint: .teal)
        default: SectionTitle(title: name, symbol: "book.fill", tint: .gray)
        }
    }
}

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

extension View {
    /// Registers the library's page route on this navigation stack: the Library tab's and My health's.
    func libraryPages(engine: HealthEngine) -> some View {
        navigationDestination(for: LibraryRoute.self) { LibraryPageView(engine: engine, id: $0.id) }
    }
}

/// How many library pages are on screen, from any tab: while one is, Clarity's screen name is
/// "Library", one fixed name for every page (US-77; no page id ever leaves the app).
@MainActor @Observable
final class LibraryPresence {
    var pagesOpen = 0
}
