import SwiftUI
import TipKit

enum Tour {
    @Parameter static var step: Int = TourStep.notStarted.rawValue
    /// A step saved without this flag belongs to the earlier tour and ends at upgrade.
    @Parameter static var keptByThisBuild: Bool = false

    static var current: TourStep { TourStep(rawValue: step) ?? .done }

    static func keep(_ next: TourStep) {
        step = next.rawValue
        keptByThisBuild = true
    }
}

@MainActor
@Observable
final class TourGuide {
    private(set) var state: TourState
    @ObservationIgnored private var sight = TourSight()
    @ObservationIgnored var analytics: Analytics?
    @ObservationIgnored var ended: (() -> Void)?
    @ObservationIgnored var scroll: ((TourTarget) -> Void)?
    @ObservationIgnored var openLabUpload: (() -> Void)?
    /// A sheet, alert or cover is up. A due tip waits so it never appears behind one.
    @ObservationIgnored var presenting: () -> Bool = { false }

    static func presenting(over window: UIWindow?) -> Bool {
        guard let shown = window?.rootViewController?.presentedViewController else { return false }
        return !shown.isBeingDismissed && shown.modalPresentationStyle != .popover
    }

    @ObservationIgnored private let keep: (TourStep) -> Void

    init(step: TourStep = Tour.current, keptHere: Bool = Tour.keptByThisBuild,
         keep: @escaping (TourStep) -> Void = { Tour.keep($0) }) {
        self.keep = keep
        if step.isTip, !keptHere {
            state = .finished
            keep(.done)
        } else {
            state = TourState(step)
        }
    }

    /// The screens are gone. Their closures hold this guide and the engine.
    func forget() { (ended, scroll, openLabUpload) = (nil, nil, nil) }

    func start() -> Bool {
        guard TourSetup.presents else { return false }
        let before = state
        send(.started)
        return state != before
    }

    func send(_ event: TourState.Event) {
        let (next, effects) = TourState.transition(state, event)
        let moved = next != state
        guard moved || !effects.isEmpty else { return }
        if next.step != state.step { keep(next.step) }
        state = next
        for effect in effects { run(effect) }
        // An anchor already where the scroll puts it never moves, so no report would come.
        if moved || effects.contains(.bringIntoView(next.step)) { look() }
    }

    private func run(_ effect: TourState.Effect) {
        switch effect {
        case .bringIntoView(let step): if let target = sight.targets[step] { scroll?(target) }
        case .logged(let step, let skipped): if let event = Analytics.Event.tip(step, skipped: skipped) { analytics?.event(event) }
        case .openLabUpload: openLabUpload?()
        case .toTop: scroll?(.top)
        case .tourEnded: ended?()
        }
    }

    private var due: (step: TourStep, bringing: Bool)? {
        switch state {
        case .waiting(let step): (step, false)
        case .bringing(let step): (step, true)
        default: nil
        }
    }

    private func look(after moment: TourSight.Moment = .moved) {
        guard TourSetup.presents, let due, let event = sight.look(due.step, bringing: due.bringing, after: moment),
              !presenting() else { return }
        send(event)
    }


    func listShown(_ shown: Bool) {
        guard shown != sight.shown else { return }
        sight.shown = shown
        look(after: .returned)
    }

    func coverUp(_ up: Bool) {
        guard up != sight.coverUp else { return }
        sight.coverUp = up
        look(after: .returned)
    }

    func listMoving(_ moving: Bool) {
        guard moving != sight.moving else { return }
        sight.moving = moving
        if !moving { look(after: .stopped) }
    }

    func listBounds(_ bounds: CGRect) {
        if bounds.width != listWidth { listWidth = bounds.width }
        changingSight { $0.bounds = bounds }
    }

    /// `sight` is not observed and the card must redraw when the width changes.
    private(set) var listWidth: CGFloat = 0

    var isLive: Bool { state != .finished }

    /// Never size from the anchor. At the largest text size the first row reports its label's width.
    var cardWidth: CGFloat { listWidth > 0 ? min(listWidth - 32, 440) : 360 }

    func listScrolled(_ scroll: TourScroll) {
        changingSight { $0.scroll = scroll }
    }

    func anchor(_ step: TourStep, at frame: CGRect?) { changingSight { $0.anchors[step] = frame } }

    func targets(_ targets: [TourStep: TourTarget]) {
        guard targets != sight.targets else { return }
        sight.targets = targets
        look(after: .returned)
    }

    /// Keep frames before the tour starts. Onboarding ends over a list already drawn.
    private func changingSight(_ change: (inout TourSight) -> Void) {
        guard TourSetup.presents, state != .finished else { return }
        guard let due else { return change(&sight) }
        let before = sight.onScreen(due.step)
        change(&sight)
        if due.bringing || sight.onScreen(due.step) != before { look() }
    }
}

protocol TourTip {
    static var step: TourStep { get }
    static func line(_ words: ResolvedWords) -> String
    static var actionTitle: String? { get }
    /// The anchor's side the card sits on.
    static var side: Edge { get }
}

extension TourTip {
    static var actionTitle: String? { nil }
    static var side: Edge { .bottom }
    /// The last tip has nothing left to skip.
    static var skippable: Bool { step.next != .done }
    static var counter: String { "\(step.rawValue)/\(tipCount)" }
    static func spokenCounter(_ words: ResolvedWords) -> String { words.tour.spoken.filled(["index": "\(step.rawValue)", "count": "\(tipCount)"]) }
    private static var tipCount: Int { TourStep.allCases.filter(\.isTip).count }
    static func nextTitle(_ words: ResolvedWords) -> String { step.next == .done ? words.tour.done : words.tour.next }
}

struct SnapshotTip: TourTip {
    static let step = TourStep.snapshot
    static func line(_ words: ResolvedWords) -> String { "Your numbers, grouped by topic. Tap any row for its history and what it means." }
    /// Above, so the card never covers the numbers it describes.
    static let side = Edge.top
}

struct FoundationTip: TourTip {
    static let step = TourStep.foundation
    static func line(_ words: ResolvedWords) -> String { "Each card comes with the reason and the evidence. Tap a card to read it." }
}

struct BloodTestsTip: TourTip {
    static let step = TourStep.bloodTests
    static func line(_ words: ResolvedWords) -> String { "\(words.tour.bloodTests) You can upload lab reports to fill these in for you." }
    static let actionTitle: String? = uploadLabsLabel
}

extension View {
    /// `rowTop` is the room above the anchor in its row.
    func tourTip<T: TourTip>(_ tip: T, rowTop: CGFloat = 0) -> some View { modifier(TourTipAnchor<T>(rowTop: rowTop)) }
}

private struct TourTipAnchor<T: TourTip>: ViewModifier {
    let rowTop: CGFloat
    @Environment(TourGuide.self) private var tour: TourGuide?
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        // Above a row there is too little height for the card at accessibility sizes.
        let above = T.side == .top && !typeSize.isAccessibilitySize
        let up = tour?.state == .showing(T.step)
        let running = tour?.isLive ?? false
        content
            .onGeometryChange(for: CGRect.self) { [rowTop] in
                guard running else { return .null }
                let frame = $0.frame(in: .global)
                return CGRect(x: frame.minX, y: frame.minY - rowTop, width: frame.width, height: frame.height + rowTop)
            } action: { tour?.anchor(T.step, at: $0.isNull ? nil : $0) }
            .onDisappear { tour?.anchor(T.step, at: nil) }
            .popover(isPresented: Binding(get: { up }, set: { if !$0 { tour?.send(.closed(T.step)) } }), arrowEdge: above ? .bottom : .top) {
                TourTipCard(tip: T.self, width: tour?.cardWidth ?? 360) { tour?.send($0) }
                    .onDisappear { tour?.send(.gone(T.step)) }
                    .presentationCompactAdaptation(.popover)
                    // On glass, dark mode's accent text fell to 2.6:1 where a light patch showed through.
                    .presentationBackground(Color(.secondarySystemGroupedBackground))
            }
    }
}

private struct TourTipCard: View {
    @Environment(\.phoneWords) private var phoneWords
    let tip: any TourTip.Type
    let width: CGFloat
    let send: (TourState.Event) -> Void

    var body: some View {
        ViewThatFits(in: .vertical) {
            card
            ScrollView { card }
                .frame(minHeight: 200, idealHeight: 360)
        }
        .frame(width: width)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(tip.line(phoneWords))
                .font(.headline)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let title = tip.actionTitle {
                Button(title) { send(.acted(tip.step)) }
                    .accessibilityIdentifier("tourUpload")
                    .buttonStyle(.accent)
            }
            TourControls(tip: tip, skip: { send(.skipped(tip.step)) }, next: { send(.closed(tip.step)) })
        }
        .padding(20)
    }
}

private struct TourControls: View {
    @Environment(\.phoneWords) private var phoneWords
    let tip: any TourTip.Type
    let skip: () -> Void
    let next: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 4) {
                counter
                button(tip.nextTitle(phoneWords), next, weight: .semibold, alignment: .leading)
                if tip.skippable { button(phoneWords.tour.skip, skip, weight: .regular, alignment: .leading) }
            }
        } else {
            HStack(spacing: 8) {
                if tip.skippable { button(phoneWords.tour.skip, skip, weight: .regular, alignment: .leading) }
                counter
                button(tip.nextTitle(phoneWords), next, weight: .semibold, alignment: .trailing)
            }
        }
    }

    private var counter: some View {
        Text(tip.counter)
            .font(.subheadline.monospacedDigit())
            .accessibilityLabel(tip.spokenCounter(phoneWords))
    }

    private func button(_ title: String, _ action: @escaping () -> Void, weight: Font.Weight, alignment: Alignment) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(weight))
                .frame(maxWidth: .infinity, minHeight: 44, alignment: alignment)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
    }
}

enum TourSetup {
    static let showTipsArgument = "--show-tips"

    enum Mode: Equatable { case none, hidden, fresh, normal }

    @MainActor static var presents = true

    static func mode(environment: [String: String], arguments: [String]) -> Mode {
        if environment["XCTestConfigurationFilePath"] != nil { return .none }
        guard arguments.contains(Analytics.uiTestingArgument) else { return .normal }
        return arguments.contains(showTipsArgument) ? .fresh : .hidden
    }

    @MainActor static func configure(environment: [String: String] = ProcessInfo.processInfo.environment,
                                     arguments: [String] = ProcessInfo.processInfo.arguments) {
        switch mode(environment: environment, arguments: arguments) {
        case .none: return
        case .hidden: presents = false
        case .fresh:
            #if DEBUG
            // A demo record must never reset the phone's own tips store.
            if DemoRecord.isOn { break }
            #endif
            try? Tips.resetDatastore()
        case .normal: break
        }
        #if DEBUG
        // Keep demo tips in their own folder so the phone's tour is never marked seen.
        if DemoRecord.isOn, let folder = try? DemoRecord.recordFolder() {
            try? Tips.configure([.datastoreLocation(.url(folder.appending(path: "Tips")))])
            return
        }
        #endif
        try? Tips.configure()
    }
}
