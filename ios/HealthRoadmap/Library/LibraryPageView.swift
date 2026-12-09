import SwiftUI

/// One library page for reading (US-77): its group, title and summary, then each section with its heading
/// and blocks (paragraphs, bullets, numbered steps, Dr Brad's view, a note), then its sources as links. The
/// text is the data's, drawn as given. A comfortable measure on wide screens, Dynamic Type throughout, a
/// heading trait on every heading for VoiceOver. A draft page carries a small "Draft for review" tag.
struct LibraryPageView: View {
    let engine: HealthEngine
    let id: String
    @State private var load = LibraryLoad<LibraryPage>.loading
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?
    @Environment(\.analytics) private var analytics

    var body: some View {
        Group {
            switch load {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed: LibraryUnavailable()
            case .loaded(let page): LibraryReader(page: page)
            }
        }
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

private extension LibraryLoad<LibraryPage> {
    /// The bar's title once the page is read.
    var title: String { if case .loaded(let page) = self { page.title } else { "" } }
}

/// The page's text, laid out for reading.
struct LibraryReader: View {
    let page: LibraryPage
    /// The widest line of text: about 70 characters of body text, so a line is easy to follow on an iPad.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 32) {
                header
                ForEach(Array(page.sections.enumerated()), id: \.offset) { _, section in
                    VStack(alignment: .leading, spacing: 14) {
                        Text(section.heading)
                            .font(.title3.weight(.semibold))
                            .accessibilityAddTraits(.isHeader)
                        ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in LibraryBlockView(block: block) }
                    }
                }
                if !page.sources.isEmpty { LibrarySources(sources: page.sources) }
            }
            .frame(maxWidth: measure, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            // The group and the draft tag side by side while both fit on one line each; else stacked, so
            // neither wraps mid-word at large text sizes ("me-/tabolism", seen 2026-12-09).
            let group = LibraryGroupStyle(page.group).title
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
            let tag = page.draft ? StatusCapsule(label: "Draft for review", tone: nil) : nil
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .center, spacing: 8) {
                    group.fixedSize()
                    Spacer(minLength: 8)
                    tag.fixedSize()
                }
                VStack(alignment: .leading, spacing: 8) { group; tag }
            }
            Text(page.title)
                .font(.largeTitle.weight(.bold))
                .accessibilityAddTraits(.isHeader)
            Text(page.summary)
                .font(.title3)
                .foregroundStyle(.secondary)
                .lineSpacing(3)
        }
    }
}

/// One block of a section.
struct LibraryBlockView: View {
    let block: LibraryPage.Block
    /// A step's number sits in a circle that grows with the text.
    @ScaledMetric(relativeTo: .body) private var stepSize = 26.0

    var body: some View {
        switch block {
        case .paragraph(let text):
            Prose(text)
        case .bullets(let items):
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Circle().fill(Color.accentColor).frame(width: 6, height: 6)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 4 }
                            .accessibilityHidden(true)
                        Prose(item)
                    }
                }
            }
        case .steps(let items):
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(index + 1)")
                            .font(.subheadline.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(Color.accentColor)
                            .frame(minWidth: stepSize, minHeight: stepSize)
                            .background(Color.accentColor.opacity(Color.statusFill), in: Circle())
                            .accessibilityLabel("Step \(index + 1)")
                        Prose(item)
                    }
                }
            }
        case .view(let label, let paragraphs):
            VStack(alignment: .leading, spacing: 10) {
                Label(label, systemImage: "quote.opening")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityAddTraits(.isHeader)
                ForEach(Array(paragraphs.enumerated()), id: \.offset) { _, text in Prose(text) }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.accentColor.opacity(0.07), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(alignment: .leading) {
                UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, style: .continuous)
                    .fill(Color.accentColor.opacity(0.6))
                    .frame(width: 4)
            }
            .accessibilityElement(children: .contain)
        case .note(let text):
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: "info.circle").foregroundStyle(.secondary).accessibilityHidden(true)
                Text(text).font(.callout).foregroundStyle(.secondary).lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}

/// Body text for reading: the body style, a little extra leading, never cut short.
private struct Prose: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.body).lineSpacing(5).fixedSize(horizontal: false, vertical: true)
    }
}

/// The page's sources, each a link that opens in Safari; a source with no https address shows as text.
struct LibrarySources: View {
    let sources: [LibraryPage.Source]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Divider().padding(.bottom, 16)
            Text("Sources").font(.headline).accessibilityAddTraits(.isHeader).padding(.bottom, 4)
            // Each source a full-width row at least 44 pt tall, so a tap lands on the one meant.
            ForEach(sources, id: \.self) { source in
                if let url = source.link {
                    Link(destination: url) { row(source.label, symbol: "arrow.up.right.square") }
                        .accessibilityHint("Opens in Safari")
                } else {
                    row(source.label, symbol: nil).foregroundStyle(.secondary)
                }
            }
        }
    }

    /// One source's row: the link symbol (a blank of its width for a plain source, so labels line up), then the label.
    private func row(_ label: String, symbol: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol ?? "arrow.up.right.square").opacity(symbol == nil ? 0 : 1).accessibilityHidden(true)
            Text(label).multilineTextAlignment(.leading)
        }
        .font(.footnote)
        // The same padding on every row, so one- and two-line sources keep one rhythm.
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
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
