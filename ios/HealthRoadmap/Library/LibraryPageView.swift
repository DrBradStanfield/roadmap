import SwiftUI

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
        // Log only that a page was opened, never which.
        .onAppear {
            presence?.pagesOpen += 1
            analytics?.event(.libraryPageOpened)
        }
        .onDisappear { presence?.pagesOpen -= 1 }
    }
}

extension LibraryLoad<LibraryRead> {
    var title: String { if case .loaded(let read) = self { read.page.title } else { "" } }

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
    func libraryRead(id: String) -> LibraryRead? {
        guard let page = try? libraryPage(id: id) else { return nil }
        let reading = libraryReading(id: id) ?? .plain(page)
        let named = Set(reading.sections.compactMap(\.figure))
        return LibraryRead(page: page, reading: reading, figures: named.reduce(into: [:]) { $0[$1] = libraryFigure($1) })
    }
}

struct LibraryReader: View {
    let read: LibraryRead
    private var page: LibraryPage { read.page }
    // Max line width in points.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                // Lazy so drawings further down play when scrolled into view, not on page open.
                LazyVStack(alignment: .leading, spacing: 44) {
                    ForEach(Array(read.reading.sections.enumerated()), id: \.offset) { _, section in
                        ReadingSectionView(section: section, figure: read.figure(for: section))
                    }
                }
                // Keep playback state separate for each page.
                .id(page.id)
                .padding(.top, 36)
                if !page.sources.isEmpty { LibrarySources(sources: page.sources, folds: read.reading.folds).padding(.top, 48) }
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
            Text(page.summary)
                .font(.title3)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Color.accentColor).frame(width: 3).accessibilityHidden(true) }
        }
    }
}

struct ReadingSectionView: View {
    let section: LibraryReadingSection
    let figure: SceneArt?
    @State private var playback = FigurePlayback.ready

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
                ReadingPieceView(piece: piece, figure: figure, marked: playback.markedStep) { send(.tapped(step: $0)) }
            }
            if let figure, !leads { FigureStage(figure: figure, playback: playback, send: send).padding(.top, 6) }
        }
        .padding(urgent ? 18 : 0)
        .background { if urgent { RoundedRectangle.cardShape.fill(Color.status("urgent").opacity(0.08)) } }
    }

    private func send(_ event: FigurePlayback.Event) {
        guard let figure else { return }
        let ends = figure.scene.segmentEnds
        let next = FigurePlayback.transition(playback, event, segments: ends.count)
        guard next != playback else { return }
        switch next {
        case .playing(let run, let segment):
            let length = ends[segment] - (segment == 0 ? 0 : ends[segment - 1])
            withAnimation(.linear(duration: figure.scene.duration * length)) { playback = next } completion: {
                send(.finished(run: run, segment: segment))
            }
        case .settled where playback == .ready:
            playback = next
        default:
            withAnimation(.easeInOut(duration: 0.3)) { playback = next }
        }
    }
}

/// Must use a destination NavigationLink, not a value link. The parent metric page uses
/// navigationDestination(item:), and iOS draws a path-appended value under it.
struct AboutLibraryLink: View {
    let engine: HealthEngine
    let link: LibraryLink

    var body: some View {
        Section {
            NavigationLink {
                LibraryPageView(engine: engine, id: link.id)
            } label: {
                Label(link.displayLabel, systemImage: "book.closed")
            }
        }
    }
}

struct MeasureWaistLink: View {
    let engine: HealthEngine
    let open: (LibraryLink) -> Void
    @State private var link: LibraryLink?

    var body: some View {
        Group {
            if let link {
                Divider().padding(.leading, 16)
                Button { open(link) } label: {
                    HStack(spacing: 12) {
                        Label(link.displayLabel, systemImage: "book.closed")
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
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle())
            } else {
                // SwiftUI needs a view here for .task to run before the link loads.
                Color.clear.frame(height: 0).accessibilityHidden(true)
            }
        }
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
