import SwiftUI

/// The reading template's blocks, shared by library pages and question cards (US-77): paragraphs, bullets with
/// hanging indents, numbered steps joined by a fine line, Dr Brad's view on a tinted ground, a note with an
/// information symbol, and the sources. Each draws the data's text as given, whole, never cut short.
struct LibraryBlockView: View {
    let block: LibraryPage.Block

    var body: some View {
        switch block {
        case .paragraph(let text):
            Prose(text)
        case .bullets(let items):
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    // The dot hangs in its own column; wrapped lines return under the text, not under the dot.
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Circle().fill(Color.accentColor).frame(width: 6, height: 6)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 4 }
                            .accessibilityHidden(true)
                        Prose(item)
                    }
                }
            }
        case .steps(let items):
            NumberedSteps(items: items)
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

/// Steps as a numbered sequence down the page, each number joined to the next by a fine line. With a figure, each
/// step has its still beside it (under it at the largest text sizes), so every step reads without waiting for a play.
struct NumberedSteps: View {
    let items: [String]
    var figure: LibraryFigure?
    /// Each step's still, one per item, when `figure` is set.
    var stills: [Double] = []
    /// The number's circle grows with the text; the text drops to sit centred on it.
    @ScaledMetric(relativeTo: .body) private var badge = 28.0
    @ScaledMetric(relativeTo: .body) private var textDrop = 3.0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                let last = index == items.count - 1
                HStack(alignment: .top, spacing: 14) {
                    Text("\(index + 1)")
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(Color.accentColor)
                        .frame(width: badge, height: badge)
                        .background(Color.accentColor.opacity(Color.statusFill), in: Circle())
                        .accessibilityLabel("Step \(index + 1)")
                    content(item, still: index < stills.count ? stills[index] : nil)
                        .padding(.top, textDrop)
                }
                .padding(.bottom, last ? 0 : 22)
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
    }

    @ViewBuilder
    private func content(_ item: String, still: Double?) -> some View {
        if let figure, let still {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 12) {
                    Prose(item)
                    figure.still(still, height: 88)
                }
            } else {
                HStack(alignment: .top, spacing: 14) {
                    Prose(item).frame(maxWidth: .infinity, alignment: .leading)
                    figure.still(still, height: 64)
                }
            }
        } else {
            Prose(item)
        }
    }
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
/// page they fold under a quiet "Sources" button at the end; a question card shows them open.
struct LibrarySources: View {
    let sources: [LibraryPage.Source]
    var folds = false
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Divider().padding(.bottom, folds ? 4 : 16)
            if folds {
                Button {
                    withAnimation(.snappy(duration: 0.3)) { open.toggle() }
                } label: {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Sources").font(.headline)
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
                Text("Sources").font(.headline).accessibilityAddTraits(.isHeader).padding(.bottom, 4)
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
