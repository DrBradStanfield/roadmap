import SwiftUI

extension View {
    /// A grouped background vanishes into its own list row in dark mode.
    func diagramCard(cornerRadius: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return background(Color(.tertiarySystemFill), in: shape)
            .overlay(shape.strokeBorder(Color(.separator)))
    }
}
