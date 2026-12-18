import SwiftUI

/// One library page for reading (US-77), drawn by the reading template (`LibraryReader`): its group, title and
/// summary, then each section with its heading and blocks (paragraphs, bullets, numbered steps, Dr Brad's view, a
/// note), then its sources. The text is the data's, drawn as given. A comfortable measure on wide screens, Dynamic
/// Type throughout, a heading trait on every heading for VoiceOver.
struct LibraryPageView: View {
    let engine: HealthEngine
    let id: String
    @State private var load = LibraryLoad<LibraryRead>.loading
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?
    @Environment(\.analytics) private var analytics

    var body: some View {
        load.reading()
        .background(Color(.systemBackground))
        .navigationTitle(load.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: id) { load = await LibraryLoad(engine.libraryRead(id: id)) }
        // US-77's usage signal: that a page was opened, never which.
        .onAppear {
            presence?.pagesOpen += 1
            analytics?.event(.libraryPageOpened)
        }
        .onDisappear { presence?.pagesOpen -= 1 }
    }
}

extension LibraryLoad<LibraryRead> {
    /// The bar's title once the page is read.
    var title: String { if case .loaded(let read) = self { read.page.title } else { "" } }

    /// The load drawn: a spinner, the page unavailable, or the page to read.
    func reading() -> some View {
        Group {
            switch self {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed: LibraryUnavailable()
            case .loaded(let read): LibraryReader(read: read)
            }
        }
    }
}

extension HealthEngine {
    /// A page and how it reads: health-core's reading, or the page's plain blocks without one. Nil for no page.
    func libraryRead(id: String) -> LibraryRead? {
        guard let page = try? libraryPage(id: id) else { return nil }
        return LibraryRead(page: page, reading: libraryReading(id: id) ?? .plain(page))
    }
}

/// The reading template every library page gets: a quiet group label, the title, the summary as the takeaway, then
/// each section as health-core reads it (`LibraryReading`), with generous space between, and the sources folded at
/// the end. The words are the page's, whole.
struct LibraryReader: View {
    let read: LibraryRead
    private var page: LibraryPage { read.page }
    /// The widest line of text: about 70 characters of body text, so a line is easy to follow on an iPad.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                // Lazy, so a drawing further down plays when it comes on screen, not while the page opens.
                LazyVStack(alignment: .leading, spacing: 44) {
                    ForEach(Array(read.reading.sections.enumerated()), id: \.offset) { _, section in
                        ReadingSectionView(section: section)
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

/// One section: its heading close above its text, a leading drawing above the text and a following one below it.
/// The section holds its drawing's playback; when the drawing goes with the section's steps, the step being drawn is
/// marked, and once the play is over a tap on a step shows that step's moment in the drawing.
struct ReadingSectionView: View {
    let section: LibraryReadingSection
    @State private var playback = FigurePlayback.ready

    private var figure: LibraryFigureKey? { section.figure.flatMap { $0.drawn ? $0 : nil } }
    private var leads: Bool { section.figurePlace == .leads }
    private var urgent: Bool { section.urgent == true }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(section.heading)
                .font(.title3.weight(.semibold))
                .foregroundStyle(urgent ? Color.status("urgent") : Color.primary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let figure, leads { FigureStage(figure: figure, playback: playback, send: send).padding(.bottom, 6) }
            ForEach(Array(section.pieces.enumerated()), id: \.offset) { _, piece in
                if case .list(let lead, true, let items) = piece, let figure, figure.tiesSteps(items.count) {
                    ListPiece(lead: lead, ordered: true, items: items, marked: playback.markedStep) { send(.tapped(step: $0)) }
                } else {
                    ReadingPieceView(piece: piece)
                }
            }
            if let figure, !leads { FigureStage(figure: figure, playback: playback, send: send).padding(.top, 6) }
        }
        // An urgent section (call your emergency number) stands on a soft ground of the urgent tone, so it is found first.
        .padding(urgent ? 18 : 0)
        .background { if urgent { RoundedRectangle.cardShape.fill(Color.status("urgent").opacity(0.08)) } }
    }

    /// Takes the next playback state. A play runs one linear clock segment by segment, each segment's end sending
    /// the next; Reduce Motion's first frame is the finished one, with nothing moving.
    private func send(_ event: FigurePlayback.Event) {
        guard let figure else { return }
        let ends = figure.segmentEnds
        let next = FigurePlayback.transition(playback, event, segments: ends.count)
        guard next != playback else { return }
        switch next {
        case .playing(let run, let segment):
            let length = ends[segment] - (segment == 0 ? 0 : ends[segment - 1])
            withAnimation(.linear(duration: figure.duration * length)) { playback = next } completion: {
                send(.finished(run: run, segment: segment))
            }
        case .settled where playback == .ready:
            playback = next
        default:
            withAnimation(.easeInOut(duration: 0.3)) { playback = next }
        }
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

/// The missing-waist card's way to the measuring steps (2026-12-18): a row at the foot of "Measure your waist
/// circumference", inside the card under a hairline, that opens the waist's own About page, where "Measuring your
/// waist" comes first. The page and its title are the engine's (`aboutPage(for: "waist")`), so the row says only what
/// the About link on the waist's page says; when the engine has no page, there is no row. My health pushes the page
/// (`open`), as it pushes a metric's page.
struct MeasureWaistLink: View {
    let engine: HealthEngine
    let open: (LibraryLink) -> Void
    @State private var link = LibraryLoad<LibraryLink>.loading

    var body: some View {
        Group {
            if link != .failed {
                Divider().padding(.leading, 16)
                // While the engine is still answering (it answers after My health's own build), a tap waits for the
                // answer and then opens the page, rather than landing on a dead row (first tap did nothing, 2026-12-18).
                Button {
                    Task {
                        if link == .loading { link = await LibraryLoad(try? engine.aboutPage(for: "waist")) }
                        if case .loaded(let page) = link { open(page) }
                    }
                } label: {
                    HStack(spacing: 12) {
                        Label(link.title.map { "About \($0)" } ?? "About", systemImage: "book.closed")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.primary)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.tertiary)
                            .accessibilityHidden(true)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 4)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    // The whole row, edge to edge and 48 pt tall, is the one hit target.
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle())
            }
        }
        .task { if link == .loading { link = await LibraryLoad(try? engine.aboutPage(for: "waist")) } }
    }
}

private extension LibraryLoad<LibraryLink> {
    var title: String? { if case .loaded(let link) = self { link.title } else { nil } }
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
