import SwiftUI

/// What only the screens know, asked before a change of engine: every screen is built again (US-25 AC92).
@MainActor
@Observable
final class OpenWork {
    /// My health's list is on screen, with no page over it.
    @ObservationIgnored var onList = false
    /// My health's tab, with no cover, sheet, alert, tour or keyboard.
    @ObservationIgnored var quiet: () -> Bool = { false }
    /// Chat holds nothing typed, waiting for an answer, failed, not saved, or still to save or undo.
    @ObservationIgnored var chatDone: () -> Bool = { true }
    /// A pull on My health, which `Launch` answers.
    @ObservationIgnored var refresh: () async -> Void = {}
    /// My health's list is scrolled to its top.
    @ObservationIgnored var atTop: () -> Bool = { false }
    /// A product in the supplement list is open.
    @ObservationIgnored var productOpen: () -> Bool = { false }
    @ObservationIgnored private(set) var touchedAt: ContinuousClock.Instant?
    @ObservationIgnored private let cards = NSHashTable<OpenCard>.weakObjects()

    var cardOpen: Bool { !cards.allObjects.isEmpty || productOpen() }

    func touched(at now: ContinuousClock.Instant = .now) { touchedAt = now }

    func opened(_ card: OpenCard) { cards.add(card) }

    /// The screens are gone. Their closures hold the parts, which must be freed.
    func forget() { (quiet, chatDone, refresh, atTop, productOpen) = ({ false }, { true }, {}, { false }, { false }) }
}

/// A card opened in place. Only its row holds it, so it ends when the card closes or its row goes.
final class OpenCard {}

/// Sees each touch in a window and takes none.
final class TouchWatch: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private let touched: () -> Void

    init(touched: @escaping () -> Void) {
        self.touched = touched
        super.init(target: nil, action: nil)
        (cancelsTouchesInView, delaysTouchesEnded, delegate) = (false, false, self)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { touched() }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { touched() }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lifted() }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lifted() }

    /// UIKit starts a recognizer again only once it has ended.
    private func lifted() {
        touched()
        state = .failed
    }

    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}

/// Hears every touch in its window for as long as it is in one.
struct TouchReader: UIViewRepresentable {
    let touched: () -> Void

    func makeUIView(context: Context) -> Probe { Probe(touched: touched) }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        private let watch: TouchWatch

        init(touched: @escaping () -> Void) {
            watch = TouchWatch(touched: touched)
            super.init(frame: .zero)
            isHidden = true
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watch.view?.removeGestureRecognizer(watch)
            window?.addGestureRecognizer(watch)
        }
    }
}

/// Put in the list's first row, it answers whether the list is at its top.
struct ListTop: UIViewRepresentable {
    let open: OpenWork?

    func makeUIView(context: Context) -> Probe {
        let probe = Probe()
        open?.atTop = { [weak probe] in probe?.atTop ?? false }
        return probe
    }

    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        /// False once the row has left the list.
        var atTop: Bool {
            guard window != nil, let list = sequence(first: self as UIView, next: \.superview).lazy.compactMap({ $0 as? UIScrollView }).first else { return false }
            return list.contentOffset.y <= 1 - list.adjustedContentInset.top
        }
    }
}
