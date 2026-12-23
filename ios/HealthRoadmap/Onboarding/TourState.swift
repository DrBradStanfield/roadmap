import SwiftUI

// TipKit stores the step across launches. Keep the raw values stable.
enum TourStep: Int, Codable, Sendable, CaseIterable {
    case notStarted, snapshot, foundation, bloodTests, done

    var next: TourStep { isTip ? TourStep(rawValue: rawValue + 1) ?? .done : self }

    var isTip: Bool { self != .notStarted && self != .done }
}

enum TourState: Equatable {
    case notStarted
    // The tip is due once its anchor is on screen and the list is at rest.
    case waiting(TourStep)
    // The list is scrolling the anchor into view.
    case bringing(TourStep)
    case showing(TourStep)
    /// Wait until the popover has gone before starting `then` so two presentations do not overlap.
    case leaving(TourStep, then: Then)
    case finished

    enum Then: Equatable { case nextTip, labUpload }

    init(_ step: TourStep) {
        switch step {
        case .notStarted: self = .notStarted
        case .done: self = .finished
        default: self = .waiting(step)
        }
    }

    // Persist the next step while leaving so a closed tip never shows again.
    var step: TourStep {
        switch self {
        case .notStarted: .notStarted
        case .waiting(let step), .bringing(let step), .showing(let step): step
        case .leaving(let step, _): step.next
        case .finished: .done
        }
    }

    // The rating prompt waits while the tour runs.
    var isRunning: Bool { self != .notStarted && self != .finished }

    enum Event: Equatable {
        // Onboarding finished on My health.
        case started
        // The tour ends when the person makes their third save.
        case ended
        case looked(TourStep, onScreen: Bool)
        // Only when the record has no anchor for this step. Scrolling off screen must never skip a tip.
        case noAnchor(TourStep)
        // Next, Done or a tap outside the popover.
        case closed(TourStep)
        // The Blood tests tip’s “Upload labs” action.
        case acted(TourStep)
        case skipped(TourStep)
        // The popover has left the screen for any reason.
        case gone(TourStep)
    }

    enum Effect: Equatable {
        case bringIntoView(TourStep)
        case logged(TourStep, skipped: Bool)
        case openLabUpload
        case toTop
        // The tour ended by a tip. RootView can now offer the cloud prompt.
        case tourEnded
    }

    static func transition(_ state: TourState, _ event: Event) -> (TourState, [Effect]) {
        switch (state, event) {
        case (.notStarted, .started):
            return (.waiting(.snapshot), [])
        case (.waiting, .ended), (.bringing, .ended), (.showing, .ended), (.leaving, .ended):
            return (.finished, [])
        case (.waiting(let due), .looked(let step, let onScreen)) where step == due,
             (.bringing(let due), .looked(let step, let onScreen)) where step == due:
            return onScreen ? (.showing(due), []) : (.bringing(due), [.bringIntoView(due)])
        case (.waiting(let due), .noAnchor(let step)) where step == due,
             (.bringing(let due), .noAnchor(let step)) where step == due,
             (.showing(let due), .gone(let step)) where step == due:
            return passed(due)
        case (.showing(let up), .closed(let step)) where step == up:
            return up.next == .done ? passed(up) : (.leaving(up, then: .nextTip), [.logged(up, skipped: false)])
        case (.showing(let up), .acted(let step)) where step == up && up == .bloodTests:
            return (.leaving(up, then: .labUpload), [.logged(up, skipped: false)])
        case (.showing(let up), .skipped(let step)) where step == up:
            return (.finished, [.logged(up, skipped: true), .toTop, .tourEnded])
        case (.leaving(let left, .nextTip), .gone(let step)) where step == left:
            return (TourState(left.next), [])
        case (.leaving(let left, .labUpload), .gone(let step)) where step == left:
            return (.finished, [.openLabUpload, .toTop, .tourEnded])
        default:
            return (state, [])
        }
    }

    private static func passed(_ step: TourStep) -> (TourState, [Effect]) {
        step.next == .done ? (.finished, [.logged(step, skipped: false), .toTop, .tourEnded]) : (.waiting(step.next), [.logged(step, skipped: false)])
    }
}

struct TourTarget: Equatable {
    let id: String
    // False aligns the anchor to the middle of the list.
    let atTop: Bool

    static let top = TourTarget(id: "tour.top", atTop: true)
}

struct TourScroll: Equatable {
    var offset: CGFloat
    var range: ClosedRange<CGFloat>
}

struct TourSight: Equatable {
    // My health is the selected tab with nothing pushed over it and no sheet up.
    var shown = false
    // The first-run cover is up or still going.
    var coverUp = false
    // User or iOS scrolling (`onScrollPhaseChange`, iOS 18+).
    // Use `arrived` for the tour’s own scroll.
    var moving = false
    /// Visible rect in global coordinates, excluding safe areas.
    var bounds = CGRect.zero
    /// Nil below iOS 18.
    var scroll: TourScroll?
    /// Anchor frames in global coordinates while drawn, including scroll alignment insets.
    var anchors: [TourStep: CGRect] = [:]
    // Include every step this record can draw, even off screen.
    var targets: [TourStep: TourTarget] = [:]

    enum Moment {
        // An anchor or the offset moved.
        case moved
        // The list came back, the cover went away or new anchors appeared.
        case returned
        // The user’s or iOS’s own scroll ended.
        case stopped
    }

    func look(_ step: TourStep, bringing: Bool, after moment: Moment) -> TourState.Event? {
        guard shown, !coverUp else { return nil }
        guard targets[step] != nil else { return .noAnchor(step) }
        guard !moving else { return nil }
        guard bringing else { return .looked(step, onScreen: onScreen(step)) }
        if arrived(step) { return .looked(step, onScreen: true) }
        switch moment {
        case .moved: return nil
        case .returned: return .looked(step, onScreen: false)
        case .stopped: return .looked(step, onScreen: onScreen(step))
        }
    }

    // The whole anchor or 44 points of a taller one.
    func onScreen(_ step: TourStep) -> Bool {
        guard let frame = anchors[step], !bounds.isEmpty else { return false }
        let seen = frame.intersection(bounds)
        return !seen.isNull && seen.height >= min(frame.height, 44) - 0.5
    }

    // Use position, never elapsed time. Below iOS 18, on screen is enough.
    func arrived(_ step: TourStep) -> Bool {
        guard let frame = anchors[step], let target = targets[step], frame.intersects(bounds) else { return false }
        guard let scroll else { return onScreen(step) }
        let still = target.atTop ? frame.minY - bounds.minY : frame.midY - bounds.midY
        return abs(still) <= Self.slack || (still > 0 && scroll.offset >= scroll.range.upperBound - 1)
            || (still < 0 && scroll.offset <= scroll.range.lowerBound + 1)
    }

    /// Points. Scrolling to top leaves Blood tests' row 5 pt above the top edge (section spacing),
    /// and the last scroll frames move a few points at a time on iOS.
    static let slack: CGFloat = 12
}
