import SwiftUI

/// A question card, open (`QuestionCard`): the question as its title, a one-line lead, the "What numbers to look
/// at" callout when the card has one, then each short section
/// under a small heading, its bullets or steps drawn by the library's own block views, then the sources. Static
/// text, the same for every reader. A comfortable measure on wide screens, Dynamic Type throughout, a heading trait
/// on every heading. While Clarity can see it, the screen is named "Library", as a library page is (US-77).
struct QuestionCardSheet: View {
    let card: QuestionCard
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?
    @Environment(\.analytics) private var analytics
    @Environment(\.dismiss) private var dismiss
    /// About 70 characters of body text a line, so a line is easy to follow on an iPad.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 10) {
                    Text(card.title)
                        .font(.title.weight(.bold))
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(card.lead)
                        .font(.title3)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !card.numbers.isEmpty { NumbersCallout(groups: card.numbers, note: card.numbersNote) }
                ForEach(card.sections, id: \.heading) { section in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(section.heading)
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in LibraryBlockView(block: block) }
                    }
                }
                LibrarySources(sources: card.sources)
            }
            .frame(maxWidth: measure, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
        }
        .background(Color(.systemBackground))
        .firmTopEdge()
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
        // The library's usage signal: that a page was opened, never which.
        .onAppear {
            presence?.pagesOpen += 1
            analytics?.event(.libraryPageOpened)
        }
        .onDisappear { presence?.pagesOpen -= 1 }
    }
}

/// "What numbers to look at": a quiet reference box under the lead, in the diagrams' neutral fill (no status colour,
/// no icon). Its title matches the section headings; a group's label (BMI, HbA1c) is a small grey caption read before
/// its lines; the lines are plain rows, numbers unstyled; a card's note closes the box, small and grey. Static lines, the same for every reader: it reads no record.
private struct NumbersCallout: View {
    let groups: [QuestionCard.NumbersGroup]
    let note: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(QuestionCard.numbersTitle)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                VStack(alignment: .leading, spacing: 8) {
                    if let label = group.label {
                        Text(label)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(group.lines, id: \.self) { line in
                        Text(line)
                            .font(.subheadline)
                            .lineSpacing(3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            if let note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .diagramCard(cornerRadius: 14)
    }
}
