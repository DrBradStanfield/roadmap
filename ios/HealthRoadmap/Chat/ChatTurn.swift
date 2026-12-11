import Foundation

/// The chat's turn (US-52 AC6d, AC23): one state, changed only through `transition`. Each turn
/// has a number minted at its send, and each landing names the number it was asked under, so a
/// late landing from a stopped or ended turn changes nothing. The running request is the effect
/// ChatView holds; it is never read as the mode.
/// A hand port of the web's `Turn` in packages/health-core/src/chat-turn.ts, replayed against
/// chat-turn-cases.json (ChatTurnTableTests). Left out, as the iPhone keeps them elsewhere: the
/// streamed words (ChatTranscript), the chat a turn was asked under (History and New chat are
/// locked while a turn runs) and who erased (the phone treats both alike).
/// iPhone only, with no web twin: `answered` and `stop` (ChatTurnTableTests' phone rows).
enum ChatTurn: Equatable {
    /// No turn in flight; `turn` is the last number minted.
    case idle(turn: Int)
    /// Asked; nothing streamed yet.
    case sending(turn: Int)
    /// The answer is streaming.
    case streaming(turn: Int)
    /// iPhone only: the answer is in and being saved. Too late to Stop (review R3); Send stays locked.
    case answered(turn: Int)
    /// An erase came while the turn ran: nothing it brings back is shown or saved. Send stays
    /// locked until it ends; Stop ends it now.
    case orphaned(turn: Int)

    enum Event: Equatable {
        case send
        /// A streamed line other than the answer's `done`.
        case delta(turn: Int)
        /// iPhone only: the answer's `done` line arrived.
        case answered(turn: Int)
        /// The turn ended with its answer saved.
        case done(turn: Int)
        /// The turn ended without an answer: a failure, a cut-off stream, or a dropped landing.
        case failed(turn: Int)
        /// iPhone only: the person tapped Stop.
        case stop
        /// "Delete all my data", here or by sync.
        case erase
    }

    var turn: Int {
        switch self {
        case .idle(let turn), .sending(let turn), .streaming(let turn), .answered(let turn), .orphaned(let turn): turn
        }
    }

    /// Locks Send, History and the menu.
    var busy: Bool { if case .idle = self { false } else { true } }

    /// Send shows as Stop.
    var canStop: Bool {
        switch self {
        case .sending, .streaming, .orphaned: true
        case .idle, .answered: false
        }
    }

    /// Turn `turn`'s landings still reach the screen and the history: it runs, and no Stop or erase came.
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
