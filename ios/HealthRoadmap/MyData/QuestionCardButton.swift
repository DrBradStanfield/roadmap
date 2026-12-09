import SwiftUI

/// A topic's question card buttons on My health: one card of quiet rows in the list's own style, each question
/// beside a small "?" square in the section's tint, a chevron at the end (Brad 2026-12-09: the weight and protein
/// questions in one card, ApoB in another; Lp(a) is explained on its own row's page, Brad 2026-12-10). A tap opens
/// that card in a sheet. The same rows for every reader, whatever the record holds.
struct QuestionCardButton: View {
    let cards: [QuestionCard]
    var tint: Color = .accentColor
    @State private var showing: QuestionCard?

    var body: some View {
        Section {
            // One card, its rows divided as every grouped card's are (CardRows).
            VStack(spacing: 0) {
                CardRows(cards) { card in
                    Button { showing = card } label: { QuestionRowLabel(text: card.label, tint: tint).padding(.horizontal, 16).padding(.vertical, 6) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens a short guide")
                }
            }
            .cardGround()
            .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .listSectionSpacing(.compact)
        .sheet(item: $showing) { card in
            NavigationStack {
                QuestionCardSheet(card: card)
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
    }
}

/// One question row's look: the "?" square in the tint, the question, a chevron. Shared by My health's question
/// buttons and the screening sheet's information row.
struct QuestionRowLabel: View {
    let text: String
    var tint: Color = .accentColor
    /// False inside a NavigationLink, which draws its own.
    var chevron = true
    /// The symbol's square grows with the text.
    @ScaledMetric(relativeTo: .body) private var square = 30.0

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "questionmark")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(tint.softInDark)
                .frame(width: square, height: square)
                .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .accessibilityHidden(true)
            Text(text)
                .font(.body.weight(.medium))
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 4)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}
