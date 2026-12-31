import SwiftUI

/// One of the engine's `alerts`, above every topic of My health (US-73 AC31). The web's twin is SafetyCards.tsx.
/// Its words show without a tap; only the reason and sources open.
struct SafetyCard: View {
    let card: Suggestion
    @State private var expanded = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private var tint: Color { .status(card.priority) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                if let badge = PlanCardWords.priority[card.priority] {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill").accessibilityHidden(true)
                        Text(badge)
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(tint)
                }
                SuggestionTitle(title: card.title).accessibilityAddTraits(.isHeader)
                if let date = card.readingDate { Text(date).font(.subheadline).foregroundStyle(.secondary) }
                Text(card.description).font(.subheadline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("safetyCard")
            if card.hasEvidence { evidence }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, card.hasEvidence ? 4 : 16)
        .background(tint.opacity(0.08), in: RoundedRectangle.cardShape)
        .overlay { RoundedRectangle.cardShape.strokeBorder(tint, lineWidth: 1).allowsHitTesting(false) }
        .clipShape(RoundedRectangle.cardShape)
        .bandRow(.whole)
    }

    @ViewBuilder
    private var evidence: some View {
        Button {
            withAnimation(.opening) { expanded.toggle() }
        } label: {
            // Beside "Sources" at the largest sizes, the words break mid-word.
            let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 8))
            HStack(spacing: 8) {
                line {
                    Text(PlanCardWords.evidence(reason: card.reason)).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                    if card.hasSources { SourcesMark() }
                }
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .rotationEffect(.degrees(expanded ? 180 : 0))
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .sensoryFeedback(.selection, trigger: expanded)
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
        .accessibilityHint(expanded ? "Collapses the details" : "Shows the details")
        .accessibilityIdentifier("safetyCard.evidence")
        if expanded {
            EvidenceDetails(reason: card.reason, guidelines: card.guidelines ?? [], references: card.references ?? [])
                .padding(.bottom, 12)
                .transition(.opacity)
        }
    }
}
