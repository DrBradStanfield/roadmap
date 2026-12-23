import SwiftUI

extension View {
    func tourList(proxy: ScrollViewProxy, targets: [TourStep: TourTarget], covered: Bool,
                  openLabUpload: @escaping () -> Void) -> some View {
        modifier(TourList(proxy: proxy, targets: targets, covered: covered, openLabUpload: openLabUpload))
    }
}

private struct TourList: ViewModifier {
    let proxy: ScrollViewProxy
    /// The anchors this record draws.
    let targets: [TourStep: TourTarget]
    /// A sheet or alert is up over the list.
    let covered: Bool
    let openLabUpload: () -> Void
    @Environment(TourGuide.self) private var tour: TourGuide?
    @State private var appeared = false

    private var shown: Bool { appeared && !covered }

    func body(content: Content) -> some View {
        content
            // Already inside the status bar and tab bar.
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { tour?.listBounds($0) }
            .onScrollReports(running: tour?.isLive ?? false) { tour?.listMoving($0) } scrolled: { tour?.listScrolled($0) }
            .onAppear {
                wire()
                appeared = true
            }
            .onDisappear { appeared = false }
            .onChange(of: shown, initial: true) { tour?.listShown(shown) }
            .onChange(of: targets, initial: true) { tour?.targets(targets) }
    }

    /// An instant jump lands short of an undrawn row in a lazy list.
    /// Scroll phase misses this scroll. Check arrival in scroll geometry, never on a clock.
    private func wire() {
        tour?.scroll = { [proxy] target in
            withAnimation { proxy.scrollTo(target.id, anchor: target.atTop ? .top : .center) }
        }
        tour?.openLabUpload = openLabUpload
    }
}

private extension View {
    /// Before iOS 18, scroll phase and position are unknown here.
    @ViewBuilder func onScrollReports(running: Bool, _ moving: @escaping (Bool) -> Void, scrolled: @escaping (TourScroll) -> Void) -> some View {
        if #available(iOS 18, *) {
            onScrollPhaseChange { _, phase in moving(phase != .idle) }
                .onScrollGeometryChange(for: TourScroll?.self) { geometry in
                    guard running else { return nil }
                    let insets = geometry.contentInsets
                    let lowest = -insets.top
                    let highest = max(lowest, geometry.contentSize.height + insets.bottom - geometry.containerSize.height)
                    return TourScroll(offset: geometry.contentOffset.y, range: lowest...highest)
                } action: { _, scroll in if let scroll { scrolled(scroll) } }
        } else {
            self
        }
    }
}
