import SwiftUI

/// The reading template's blocks, shared by library pages and question cards (US-77): paragraphs, bullets with
/// hanging indents, numbered steps joined by a fine line, Dr Brad's view on a tinted ground, a note with an
/// information symbol, and the sources. Each draws the data's text as given, whole, never cut short. A block is
/// drawn as its piece, so `ReadingPieceView` is the one place each kind is drawn.
struct LibraryBlockView: View {
    let block: LibraryPage.Block

    var body: some View { ReadingPieceView(piece: .init(block: block)) }
}

/// Steps as a numbered sequence down the page, each number joined to the next by a fine line. Beside a drawing that
/// goes with them, the step the drawing is on is marked (its number filled with the accent), and each step is a button
/// that shows its moment in the drawing. Every step reads in full without waiting for the drawing.
struct NumberedSteps: View {
    let items: [String]
    /// The step marked (0-based), if any.
    var marked: Int?
    /// Set when the steps go with a drawing: a tap on step `n` (0-based).
    var tap: ((Int) -> Void)?
    /// The number's circle grows with the text; the text drops to sit centred on it.
    @ScaledMetric(relativeTo: .body) private var badge = 28.0
    @ScaledMetric(relativeTo: .body) private var textDrop = 3.0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                if let tap {
                    Button { tap(index) } label: { row(index, item) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Shows this step in the illustration")
                        .accessibilityAddTraits(marked == index ? .isSelected : [])
                } else {
                    row(index, item)
                }
            }
        }
        .animation(.easeInOut(duration: 0.3), value: marked)
    }

    private func row(_ index: Int, _ item: String) -> some View {
        let last = index == items.count - 1, on = marked == index
        return HStack(alignment: .top, spacing: 14) {
            Text("\(index + 1)")
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(on ? Color.onAccent : Color.accentColor)
                .frame(width: badge, height: badge)
                .background(on ? Color.accentColor : Color.accentColor.opacity(Color.statusFill), in: Circle())
                .accessibilityLabel("Step \(index + 1)")
            Prose(item)
                .padding(.top, textDrop)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.bottom, last ? 0 : 22)
        .contentShape(Rectangle())
        // The line from this number down to the next, behind the row so it spans the row's height.
        .background(alignment: .topLeading) {
            if !last {
                Rectangle().fill(Color(.separator)).frame(width: 1)
                    .padding(.top, badge + 6).padding(.bottom, 6)
                    .offset(x: badge / 2 - 0.5)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// One piece of a section as health-core groups it (`LibraryReadingPiece`): a long paragraph as short runs, a list
/// with the line that introduces it, or a block as it is.
struct ReadingPieceView: View {
    let piece: LibraryReadingPiece
    var figure: SceneArt?
    var marked: Int?
    var tap: ((Int) -> Void)?

    /// Whether a list's steps go with its section's drawing: only when the engine says so (`tiesFigure`, health-core
    /// `tiesSteps`, US-77 AC43). An engine before it says nothing, and no step is marked (US-25 AC74).
    static func marksSteps(figure: SceneArt?, tied: Bool?) -> Bool { figure != nil && tied == true }

    var body: some View {
        switch piece {
        case .prose(let runs):
            // One paragraph: its runs closer together than two paragraphs, so it still reads as one.
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(runs.enumerated()), id: \.offset) { _, run in Prose(run) }
            }
        case .list(let lead, let ordered, let items, let layout, let column, let tied):
            let list = ReadingList(items, ordered: ordered, layout: layout, labelColumn: column)
            if Self.marksSteps(figure: figure, tied: tied) {
                ListPiece(lead: lead, list: list, marked: marked, tap: tap)
            } else {
                ListPiece(lead: lead, list: list)
            }
        case .paragraph(let text):
            Prose(text)
        case .view(let label, let paragraphs):
            VStack(alignment: .leading, spacing: 10) {
                Label(label, systemImage: "quote.opening")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityAddTraits(.isHeader)
                ForEach(Array(paragraphs.enumerated()), id: \.offset) { _, text in Prose(text) }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityElement(children: .contain)
        case .note(let text):
            NoteCallout(text: text)
        }
    }
}

/// A note with an information symbol on a quiet ground: a library page's note, and a product card's safety text (US-80 AC19).
struct NoteCallout: View {
    let text: String

    var body: some View {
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

/// A list, with the short line that introduces it a step quieter and close above it: numbered steps; rows of label
/// and text between hairlines when every item has a label; bullets with hanging indents otherwise. Steps that go with a
/// drawing take its marked step and a tap. Each labelled row reads to VoiceOver as its item, whole.
struct ListPiece: View {
    let lead: String?
    let list: ReadingList
    var marked: Int?
    var tap: ((Int) -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The label column's width, growing with the text.
    @ScaledMetric(relativeTo: .body) private var labelWidth = 104.0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let lead {
                Text(lead).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            switch list.layout {
            case .steps:
                NumberedSteps(items: list.items.map(\.whole), marked: marked, tap: tap)
            case .rows:
                rows
            case .bullets, .unknown: // `ReadingList` never keeps an unknown layout: it reads as bullets or steps.
                ForEach(Array(list.items.enumerated()), id: \.offset) { _, item in
                    // The dot hangs in its own column; wrapped lines return under the text, not under the dot.
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Circle().fill(Color.accentColor).frame(width: 6, height: 6)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 4 }
                            .accessibilityHidden(true)
                        Prose(item.whole)
                    }
                }
            }
        }
    }

    private var rows: some View {
        let columns = list.labelColumn(at: typeSize)
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(list.items.enumerated()), id: \.offset) { index, item in
                if index > 0 { Divider() }
                let label = Text(item.label ?? "").font(.body.weight(.semibold)).monospacedDigit()
                let text = Prose(item.text)
                Group {
                    if columns {
                        HStack(alignment: .firstTextBaseline, spacing: 14) { label.frame(width: labelWidth, alignment: .leading); text }
                    } else {
                        VStack(alignment: .leading, spacing: 4) { label.fixedSize(horizontal: false, vertical: true); text }
                    }
                }
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(item.whole)
            }
        }
    }
}

extension ReadingList {
    /// Whether the rows set their labels in a column at this text size: never at an accessibility size, where each
    /// label stacks above its text.
    func labelColumn(at size: DynamicTypeSize) -> Bool { labelColumn && !size.isAccessibilitySize }
}

/// Body text for reading: the body style, a little extra leading, never cut short.
struct Prose: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.body).lineSpacing(5).fixedSize(horizontal: false, vertical: true)
    }
}

/// The page's sources, each a link that opens in Safari; a source with no https address shows as text. On a library
/// page they fold under a quiet "Sources" button at the end, when health-core says to fold them; otherwise they show open.
struct LibrarySources: View {
    let sources: [LibraryPage.Source]
    let folds: Bool
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Divider().padding(.bottom, folds ? 4 : 16)
            if folds {
                Button {
                    withAnimation(.snappy(duration: 0.3)) { open.toggle() }
                } label: {
                    HStack(alignment: .firstTextBaseline) {
                        Text(LibraryLabels.sources).font(.headline)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(open ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(.isHeader)
                .accessibilityHint(open ? "Hides the sources" : "Shows the sources")
            } else {
                Text(LibraryLabels.sources).font(.headline).accessibilityAddTraits(.isHeader).padding(.bottom, 4)
            }
            if !folds || open {
                // Each source a full-width row at least 44 pt tall, so a tap lands on the one meant.
                ForEach(sources, id: \.self) { source in
                    if let url = source.link {
                        Link(destination: url) { row(source.label, symbol: "arrow.up.right.square") }
                            .accessibilityHint("Opens in Safari")
                    } else {
                        row(source.label, symbol: nil).foregroundStyle(.secondary)
                    }
                }
                .transition(.opacity)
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
