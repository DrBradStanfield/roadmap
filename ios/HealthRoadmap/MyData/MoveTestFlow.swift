import Foundation

/// `opened` counts panels opened in the sheet, so a failed write lands only on the panel that pressed it.
enum MoveTestFlow: Equatable, Sendable {
    case unasked
    case closed(opened: Int)
    case open(opened: Int, from: String, to: String, answers: [String: Keep], failure: Failure?)
    case saving(opened: Int, from: String, to: String, answers: [String: Keep])

    /// Answers are keyed by the held row's ID. Keep its value or use the moving one.
    enum Keep: String, Equatable, Sendable { case held, moving }

    enum Failure: Equatable, Sendable {
        case invalid(reason: String, message: String)
        case error
    }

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

    static let couldNotSave = "Could not save. Check your connection and try again."
    // The sheet's record was replaced before the engine was asked.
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
            return state
        case (_, .pick(let from, let to)):
            return .open(opened: state.opened + 1, from: from, to: to, answers: [:], failure: nil)
        case (.open(let opened, let from, let to, var answers, let failure), .answer(let heldId, let keep)):
            answers[heldId] = keep
            return .open(opened: opened, from: from, to: to, answers: answers, failure: failure)
        case (.saving(let opened, let from, let to, var answers), .answer(let heldId, let keep)):
            // Answers can still change, but the write uses the answers at the press.
            answers[heldId] = keep
            return .saving(opened: opened, from: from, to: to, answers: answers)
        case (.open(let opened, let from, let to, let answers, _), .press):
            return .saving(opened: opened, from: from, to: to, answers: answers)
        case (.unasked, .landed(_, .ok)), (.unasked, .landed(_, .changed)):
            return state
        case (_, .landed(_, .ok)), (_, .landed(_, .changed)):
            return .closed(opened: state.opened)
        case (.saving(let opened, let from, let to, let answers), .landed(let landed, .failed(let failure))) where landed == opened:
            return .open(opened: opened, from: from, to: to, answers: answers, failure: failure)
        case (.open(let opened, _, _, _, _), .close):
            return .closed(opened: opened)
        default:
            return state
        }
    }
}
