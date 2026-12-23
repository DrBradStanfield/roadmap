import SwiftUI

struct QuestionCardButton: View {
    let cards: [QuestionCard]
    var tint: Color = .accentColor
    let show: (QuestionCard) -> Void

    var body: some View {
        Section {
            VStack(spacing: 0) {
                CardRows(cards) { card in
                    Button { show(card) } label: { QuestionRowLabel(text: card.label, tint: tint).padding(.horizontal, 16).padding(.vertical, 6) }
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
    }
}

struct QuestionRowLabel: View {
    let text: String
    var tint: Color = .accentColor
    /// False inside a NavigationLink, which draws its own.
    var chevron = true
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
