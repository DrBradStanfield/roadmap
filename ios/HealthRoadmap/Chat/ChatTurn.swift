import Foundation

/// Change state only through `transition`. The running request never sets the mode.
/// Each reply must carry the turn number minted at Send, even if it arrives late.
enum ChatTurn: Equatable {
    /// `turn` is the last number minted.
    case idle(turn: Int)
    /// Asked, nothing streamed yet.
    case sending(turn: Int)
    case streaming(turn: Int)
    /// The answer is being saved. Too late to Stop. Send stays locked.
    case answered(turn: Int)
    /// Erased while running. Show and save nothing from this turn.
    /// Send stays locked until the turn ends or the person taps Stop.
    case orphaned(turn: Int)

    enum Event: Equatable {
        case send
        /// A streamed line other than the answer's `done`.
        case delta(turn: Int)
        /// The answer's `done` line arrived.
        case answered(turn: Int)
        /// The turn ended with its answer saved.
        case done(turn: Int)
        /// No answer, including a cut-off stream or a dropped reply.
        case failed(turn: Int)
        case stop
        /// Delete all my data, here or by sync.
        case erase
    }

    var turn: Int {
        switch self {
        case .idle(let turn), .sending(let turn), .streaming(let turn), .answered(let turn), .orphaned(let turn): turn
        }
    }

    /// Locks Send, History and the menu.
    var busy: Bool { if case .idle = self { false } else { true } }

    var canStop: Bool {
        switch self {
        case .sending, .streaming, .orphaned: true
        case .idle, .answered: false
        }
    }

    /// Replies may be shown and saved only while the turn runs without Stop or erase.
    func shows(_ turn: Int) -> Bool {
        switch self {
        case .sending(let current), .streaming(let current), .answered(let current): current == turn
        case .idle, .orphaned: false
        }
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (.idle(let last), .send): .sending(turn: last + 1)
        case (_, .send): state
        case (.sending(let turn), .delta(let landed)) where landed == turn: .streaming(turn: turn)
        case (.sending(let turn), .answered(let landed)) where landed == turn,
             (.streaming(let turn), .answered(let landed)) where landed == turn: .answered(turn: turn)
        case (.idle, .done), (.idle, .failed): state
        case (_, .done(let landed)) where landed == state.turn, (_, .failed(let landed)) where landed == state.turn: .idle(turn: state.turn)
        case (.sending(let turn), .stop), (.streaming(let turn), .stop), (.orphaned(let turn), .stop): .idle(turn: turn)
        case (.sending(let turn), .erase), (.streaming(let turn), .erase), (.answered(let turn), .erase): .orphaned(turn: turn)
        case (_, .delta), (_, .answered), (_, .done), (_, .failed), (_, .stop), (_, .erase): state
        }
    }
}
