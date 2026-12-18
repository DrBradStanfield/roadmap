import SwiftUI

/// One library page for reading (US-77), drawn by the reading template (`LibraryReader`): its group, title and
/// summary, then each section with its heading and blocks (paragraphs, bullets, numbered steps, Dr Brad's view, a
/// note), then its sources. The text is the data's, drawn as given. A comfortable measure on wide screens, Dynamic
/// Type throughout, a heading trait on every heading for VoiceOver.
struct LibraryPageView: View {
    let engine: HealthEngine
    let id: String
    @State private var load = LibraryLoad<LibraryPage>.loading
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?
    @Environment(\.analytics) private var analytics

    var body: some View {
        load.reading()
        .background(Color(.systemBackground))
        .navigationTitle(load.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: id) { load = LibraryLoad(try? await engine.libraryPage(id: id)) }
        // US-77's usage signal: that a page was opened, never which.
        .onAppear {
            presence?.pagesOpen += 1
            analytics?.event(.libraryPageOpened)
        }
        .onDisappear { presence?.pagesOpen -= 1 }
    }
}

extension LibraryLoad<LibraryPage> {
    /// The bar's title once the page is read.
    var title: String { if case .loaded(let page) = self { page.title } else { "" } }

    /// The load drawn: a spinner, the page unavailable, or the page, as `shown` gives it, to read.
    func reading(_ shown: (LibraryPage) -> LibraryPage = { $0 }) -> some View {
        Group {
            switch self {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed: LibraryUnavailable()
            case .loaded(let page): LibraryReader(page: shown(page))
            }
        }
    }
}

/// The reading template every library page gets: a quiet group label, the title, the summary as the takeaway, then
/// each section with generous space between, any drawing `LibraryPresentation` gives it, and the sources folded at the
/// end. A page with no presentation reads in its own order with no drawing. The words are the page's, whole.
struct LibraryReader: View {
    let page: LibraryPage
    /// The widest line of text: about 70 characters of body text, so a line is easy to follow on an iPad.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                // Lazy, so a drawing further down plays when it comes on screen, not while the page opens.
                LazyVStack(alignment: .leading, spacing: 44) {
                    ForEach(Array(LibraryPresentation.page(page.id).arrange(page.sections).enumerated()), id: \.offset) { _, reading in
                        ReadingSectionView(reading: reading)
                    }
                }
                .padding(.top, 36)
                if !page.sources.isEmpty { LibrarySources(sources: page.sources, folds: true).padding(.top, 48) }
            }
            .frame(maxWidth: measure, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The group, small and quiet: where the page sits in the library, not what it says.
            Text(page.group)
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.8)
                .foregroundStyle(.secondary)
                .padding(.bottom, 6)
            Text(page.title)
                .font(.largeTitle.weight(.bold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 16)
            // The summary as the takeaway: full contrast, a fine accent rule beside it.
            Text(page.summary)
                .font(.title3)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Color.accentColor).frame(width: 3).accessibilityHidden(true) }
        }
    }
}

/// One section: its heading close above its text, a leading drawing above the text and a following one below it,
/// and steps beside their stills when the section's drawing has one for each.
struct ReadingSectionView: View {
    let reading: ReadingSection

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(reading.section.heading)
                .font(.title3.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let figure = reading.figure, figure.leads { figure.player.padding(.bottom, 6) }
            ForEach(Array(reading.section.blocks.enumerated()), id: \.offset) { _, block in
                if case .steps(let items) = block, let figure = reading.figure, let stills = figure.stills(forSteps: items.count) {
                    NumberedSteps(items: items, figure: figure, stills: stills)
                } else {
                    LibraryBlockView(block: block)
                }
            }
            if let figure = reading.figure, !figure.leads { figure.player.padding(.top, 6) }
        }
    }
}

/// Each drawing's views: the played figure, and a still of it for a step.
@MainActor
extension LibraryFigure {
    @ViewBuilder
    var player: some View {
        switch self {
        case .waistMeasuring: WaistMeasureDrawing.hero()
        case .waistToHeight: WaistHeightDrawing.diagram()
        }
    }

    /// The figure at `t`, small, on the hero's ground; hidden from VoiceOver, since the step beside it says it.
    func still(_ t: Double, height: CGFloat) -> some View {
        Group {
            switch self {
            case .waistMeasuring: WaistMeasureDrawing(frame: .at(t))
            case .waistToHeight: WaistHeightDrawing(frame: .at(t))
            }
        }
        .frame(width: height * 1.2, height: height)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// A measure's "About" link (US-77): on its page whatever the value, for every measure the library has a
/// page for (`HealthEngine.aboutPage`, read by the page); none for one it has not. Opens that page in the
/// same navigation stack, as a destination link, never a value one: the metric page was pushed by My health's
/// `navigationDestination(item:)`, and a value appended to the stack's path from inside it was drawn under it,
/// so the tap showed nothing until the next input and Back then seemed dead (seen 2026-12-09).
struct AboutLibraryLink: View {
    let engine: HealthEngine
    let link: LibraryLink

    var body: some View {
        Section {
            NavigationLink {
                LibraryPageView(engine: engine, id: link.id)
            } label: {
                Label("About \(link.title)", systemImage: "book.closed")
            }
        }
    }
}

/// The missing-waist card's way to the measuring steps (2026-12-18): a row under "Measure your waist circumference"
/// that opens the waist's own About page, where "Measuring your waist" comes first. The page and its title are the
/// engine's (`aboutPage(for: "waist")`), so the row says only what the About link on the waist's page says.
struct MeasureWaistLink: View {
    let engine: HealthEngine
    @State private var link: LibraryLink?

    var body: some View {
        NavigationLink {
            if let link { LibraryPageView(engine: engine, id: link.id) }
        } label: {
            Label(link.map { "About \($0.title)" } ?? "About", systemImage: "book.closed")
        }
        .disabled(link == nil)
        .task { link = try? await engine.aboutPage(for: "waist") }
    }
}

#Preview("Weight and waist") {
    NavigationStack { LibraryPageView(engine: try! HealthEngine(), id: "weight-waist") }
}

#Preview("Dark") {
    NavigationStack { LibraryPageView(engine: try! HealthEngine(), id: "weight-waist") }
        .preferredColorScheme(.dark)
}

#Preview("Largest text") {
    NavigationStack { LibraryPageView(engine: try! HealthEngine(), id: "weight-waist") }
        .dynamicTypeSize(.accessibility5)
}

#Preview("Reduce Motion") {
    NavigationStack { LibraryPageView(engine: try! HealthEngine(), id: "weight-waist") }
        .environment(\._accessibilityReduceMotion, true)
}

#Preview("A page with no drawing") {
    NavigationStack { LibraryPageView(engine: try! HealthEngine(), id: "blood-pressure") }
}
