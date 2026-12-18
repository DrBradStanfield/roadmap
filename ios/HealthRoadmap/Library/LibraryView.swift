import SwiftUI

/// The library's shared parts (US-77): the unavailable view, the load state, the presence count Clarity reads, and the
/// list of every guide that My health's Guides row opens (AC42).

/// Why a library list or page is not shown: the engine could not give it.
struct LibraryUnavailable: View {
    var body: some View {
        ContentUnavailableView(LibraryLabels.unavailable, systemImage: "books.vertical")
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

/// Where My health's library route stands: the list of every guide, or one page (the missing-waist card's About row).
enum LibraryDestination: Hashable {
    case guides
    case page(String)
}

/// My health's last row (US-77 AC42), as the web's Guides row: the library's own label, opening the list of guides.
struct GuidesRow: View {
    let open: () -> Void

    var body: some View {
        Section {
            Button(action: open) {
                HStack {
                    Label { Text(LibraryLabels.guides) } icon: { Image(systemName: "book.closed").foregroundStyle(.tint) }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary)
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            // Plain, so the label reads as the About links' rows do (primary text, accent icon), not as an action.
            .buttonStyle(.plain)
        }
    }
}

/// Every guide (US-77 AC42), as the web's `LibraryIndex.tsx` lists them: the engine's groups and pages in its order,
/// each page its title with its summary beneath. A page opens in the same stack as a destination link, as
/// `AboutLibraryLink` does, so Back returns here and Back again to My health. The list counts as a library screen for
/// Clarity ("Library", never which page), and sends no event of its own: a page sends its own when it opens.
struct LibraryIndexView: View {
    let engine: HealthEngine
    @State private var load = LibraryLoad<LibraryIndex>.loading
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?

    var body: some View {
        Group {
            switch load {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed: LibraryUnavailable()
            case .loaded(let index): list(index)
            }
        }
        .navigationTitle(LibraryLabels.guides)
        .navigationBarTitleDisplayMode(.inline)
        .task { load = await LibraryLoad(try? engine.libraryIndex()) }
        .onAppear { presence?.pagesOpen += 1 }
        .onDisappear { presence?.pagesOpen -= 1 }
    }

    private func list(_ index: LibraryIndex) -> some View {
        List {
            ForEach(index.groups) { group in
                Section(group.title) {
                    ForEach(group.pages) { page in
                        NavigationLink {
                            LibraryPageView(engine: engine, id: page.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(page.title)
                                Text(page.summary).font(.subheadline).foregroundStyle(.secondary)
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }
}
