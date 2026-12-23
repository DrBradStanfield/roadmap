import SwiftUI


struct LibraryUnavailable: View {
    var body: some View {
        ContentUnavailableView(LibraryLabels.unavailable, systemImage: "books.vertical")
    }
}

/// Change the load state only from the engine's answer.
enum LibraryLoad<Value: Equatable>: Equatable {
    case loading, loaded(Value), failed

    /// nil means a throw or a page the library does not hold.
    init(_ value: Value?) { self = value.map(Self.loaded) ?? .failed }
}

/// Clarity uses "Library" for every page so no page id ever leaves the app.
@MainActor @Observable
final class LibraryPresence {
    var pagesOpen = 0
}
