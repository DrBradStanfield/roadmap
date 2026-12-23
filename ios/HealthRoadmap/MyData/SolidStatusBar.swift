import SwiftUI

extension View {
    /// On a tab with no title bar, iOS 26's edge effect leaves rows legible under the clock.
    /// On iPadOS 26, the title must also clear the window controls at the top left.
    func solidStatusBar() -> some View { modifier(SolidStatusBar()) }
}

private struct SolidStatusBar: ViewModifier {
    @State private var controls: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                Color.clear.frame(height: controls).background(Color(uiColor: .systemGroupedBackground), ignoresSafeAreaEdges: .top)
            }
            // The corner is measured from the window's top. The screen starts below the status bar.
            .onGeometryChange(for: CGFloat.self) { proxy in
                guard #available(iOS 26, *) else { return 0 }
                return max(0, proxy.containerCornerInsets.topLeading.height - proxy.frame(in: .global).minY)
            } action: { controls = $0 }
    }
}
