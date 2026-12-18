import Foundation

/// US-04 AC8, AC11: moving a saved blood test to another day, as one named state. A hand port of
/// health-core's move-test-flow.ts `transition`, the web's, replayed case by case from
/// move-test-flow-cases.json by MoveTestFlowTableTests (ios/architecture.md, "Native port held to a
/// generated table"). Picking a day opens the panel, each clash takes an answer, Move writes and the
/// write lands. The preview is not held here: the sheet reads it from the record (MoveTestModel).
/// `opened` counts panels opened in the sheet, so a failed write lands only on the panel that pressed it.
enum MoveTestFlow: Equatable, Sendable {
    case unasked
    case closed(opened: Int)
    case open(opened: Int, from: String, to: String, answers: [String: Keep], failure: Failure?)
    case saving(opened: Int, from: String, to: String, answers: [String: Keep])

    /// A clash's answer, keyed by the held row's id: keep the value already on the day, or use the moving one.
    enum Keep: String, Equatable, Sendable { case held, moving }

    /// How a write ended that leaves the panel open: the engine's refusal, in its own words, or a failed save.
    enum Failure: Equatable, Sendable {
        case invalid(reason: String, message: String)
        case error
    }

    /// How a write ended: `ok` and `changed` close the panel.
    enum Landing: Equatable, Sendable {
        case ok
        case changed(message: String)
        case failed(Failure)
    }

    enum Event: Equatable, Sendable {
        case pick(from: String, to: String)
        case answer(heldId: String, keep: Keep)
        case press
        case landed(opened: Int, Landing)
        case close
    }

    /// The web's words for a move whose save failed (MoveTestPanel.tsx, US-04 AC5c).
    static let couldNotSave = "Could not save. Check your connection and try again."
    /// The web's words for a test that changed underneath (health-core `MOVE_CHANGED`), for a sheet whose
    /// record was replaced before the engine was asked (a connect, a disconnect or a switch).
    static let changedWords = "This test changed on another device, so nothing moved."

    private var opened: Int {
        switch self {
        case .unasked: 0
        case .closed(let opened), .open(let opened, _, _, _, _), .saving(let opened, _, _, _): opened
        }
    }

    static func transition(_ state: MoveTestFlow, _ event: Event) -> MoveTestFlow {
        switch (state, event) {
        case (.open(_, let from, let to, _, _), .pick(let picked, let day)) where from == picked && to == day,
             (.saving(_, let from, let to, _), .pick(let picked, let day)) where from == picked && to == day:
            // The same day again keeps the panel as it is, mid-write too.
            return state
        case (_, .pick(let from, let to)):
            return .open(opened: state.opened + 1, from: from, to: to, answers: [:], failure: nil)
        case (.open(let opened, let from, let to, var answers, let failure), .answer(let heldId, let keep)):
            answers[heldId] = keep
            return .open(opened: opened, from: from, to: to, answers: answers, failure: failure)
        case (.saving(let opened, let from, let to, var answers), .answer(let heldId, let keep)):
            // Answers still change while the write runs; the write took the answers at the press.
            answers[heldId] = keep
            return .saving(opened: opened, from: from, to: to, answers: answers)
        case (.open(let opened, let from, let to, let answers, _), .press):
            return .saving(opened: opened, from: from, to: to, answers: answers)
        case (.unasked, .landed(_, .ok)), (.unasked, .landed(_, .changed)):
            return state
        case (_, .landed(_, .ok)), (_, .landed(_, .changed)):
            // A write that moved, or found the test changed, closes whatever panel is open now.
            return .closed(opened: state.opened)
        case (.saving(let opened, let from, let to, let answers), .landed(let landed, .failed(let failure))) where landed == opened:
            // A failure reaches only the panel that pressed, if it is still the one open.
            return .open(opened: opened, from: from, to: to, answers: answers, failure: failure)
        case (.open(let opened, _, _, _, _), .close):
            // Cancel waits while the write runs.
            return .closed(opened: opened)
        default:
            return state
        }
    }
}
