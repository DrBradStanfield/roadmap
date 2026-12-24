import SwiftUI

struct ReadingRowLabel: View {
    let text: String

    var body: some View {
        HStack(spacing: 12) {
            Text(text)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Color.accentColor)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
        }
        .contentShape(Rectangle())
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
