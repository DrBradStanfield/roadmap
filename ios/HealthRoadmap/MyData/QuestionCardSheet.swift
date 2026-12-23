import SwiftUI

/// While Clarity can see it, the screen is named "Library".
struct QuestionCardSheet: View {
    let card: QuestionCard
    let engine: HealthEngine
    @State private var guide: LibraryLink?
    @Environment(LibraryPresence.self) private var presence: LibraryPresence?
    @Environment(\.analytics) private var analytics
    @Environment(\.dismiss) private var dismiss
    /// About 70 characters of body text per line.
    @ScaledMetric(relativeTo: .body) private var measure = 620.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 10) {
                    Text(card.label)
                        .font(.title.weight(.bold))
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(card.lead)
                        .font(.title3)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let intro = card.intro { LibraryBlockView(block: .paragraph(intro)) }
                ForEach(card.sections, id: \.heading) { section in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(section.heading)
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in LibraryBlockView(block: block) }
                    }
                }
                LibrarySources(sources: card.sources, folds: card.folds)
                if let guide {
                    NavigationLink { LibraryPageView(engine: engine, id: guide.id) } label: {
                        Label(guide.displayLabel, systemImage: "book.closed").font(.body.weight(.medium))
                    }
                }
            }
            .frame(maxWidth: measure, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
        }
        .background(Color(.systemBackground))
        .firmTopEdge()
        .doneToolbar(dismiss)
        .task(id: card.id) { guide = await engine.guideLink(.question(card.id)) }
        // Record that a page was opened, never which.
        .onAppear {
            presence?.pagesOpen += 1
            analytics?.event(.libraryPageOpened)
        }
        .onDisappear { presence?.pagesOpen -= 1 }
    }
}
