import SwiftUI

/// Each guide is its own white card.
struct QuestionCardButton: View {
    let cards: [QuestionCard]
    let show: (QuestionCard) -> Void

    var body: some View {
        ForEach(cards) { card in
            Button { show(card) } label: {
                HStack(spacing: 12) {
                    Text(card.label)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                }
            }
            .buttonStyle(CardRowStyle())
            .accessibilityHint("Opens a short guide")
            .bandRow(.whole)
        }
    }
}
