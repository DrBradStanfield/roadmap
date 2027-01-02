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
    @ObservationIgnored private var hand = Hand.unseen
    @ObservationIgnored private let cards = NSHashTable<OpenCard>.weakObjects()

    var cardOpen: Bool { !cards.allObjects.isEmpty || productOpen() }

    /// The last sign of a reader. A screen counts as still only from the moment it was seen.
    private enum Hand {
        case unseen, down
        case still(since: ContinuousClock.Instant)
    }

    /// How long nobody has touched the screen: none before it is seen and while a finger is on it.
    var untouched: Duration {
        switch hand {
        case .unseen, .down: .zero
        case .still(let since): .now - since
        }
    }

    /// On screen from now, or a finger lifted. Clears a finger whose lift was never heard.
    func seen(at now: ContinuousClock.Instant = .now) { hand = .still(since: now) }

    /// A finger went down.
    func held() { hand = .down }

    /// A VoiceOver step. A finger on the screen stays one.
    func touched(at now: ContinuousClock.Instant = .now) {
        if case .down = hand { return }
        seen(at: now)
    }

    func opened(_ card: OpenCard) { cards.add(card) }

    /// The screens are out of sight, and say these again when they come back. Chat does not, so its own answer stays.
    func hide() { (quiet, refresh, atTop, productOpen) = ({ false }, {}, { false }, { false }) }

    /// The screens are gone. Their closures hold the parts, which must be freed.
    func forget() {
        hide()
        chatDone = { true }
    }
}

/// A card opened in place. Only its row holds it, so it ends when the card closes or its row goes.
final class OpenCard {}

/// Sees each touch in a window and takes none.
final class TouchWatch: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private let held: () -> Void
    private let lifted: () -> Void
    private var fingers: Set<UITouch> = []

    init(held: @escaping () -> Void, lifted: @escaping () -> Void) {
        (self.held, self.lifted) = (held, lifted)
        super.init(target: nil, action: nil)
        (cancelsTouchesInView, delaysTouchesEnded, delegate) = (false, false, self)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        fingers.formUnion(touches)
        held()
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }

    /// UIKit starts a recognizer again only once it has ended, so it ends with the last finger.
    private func lift(_ touches: Set<UITouch>) {
        fingers.subtract(touches)
        guard fingers.isEmpty else { return }
        lifted()
        state = .failed
    }

    /// UIKit tells it of no more lifts after this.
    override func reset() {
        super.reset()
        guard !fingers.isEmpty else { return }
        fingers = []
        lifted()
    }

    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}

/// Hears every touch in its window for as long as it is in one.
struct TouchReader: UIViewRepresentable {
    let open: OpenWork

    func makeUIView(context: Context) -> Probe { Probe(open) }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        private let watch: TouchWatch

        init(_ open: OpenWork) {
            watch = TouchWatch(held: { [weak open] in open?.held() }, lifted: { [weak open] in open?.seen() })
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
        probe.open = open
        return probe
    }

    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        weak var open: OpenWork?

        /// Said again on each return to the window: a screen that disappears clears it (`OpenWork.hide`).
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { open?.atTop = { [weak self] in self?.atTop ?? false } }
        }

        /// False once the row has left the list.
        var atTop: Bool {
            guard window != nil, let list = sequence(first: self as UIView, next: \.superview).lazy.compactMap({ $0 as? UIScrollView }).first else { return false }
            return list.contentOffset.y <= 1 - list.adjustedContentInset.top
        }
    }
}
