import Observation

/// The suggested list's saves, one at a time in the order the person made them, so the last one wins.
@MainActor
@Observable
final class SuggestedSupplementSaves {
    enum Change: Equatable {
        case rename(SupplementListRow, to: String)
        case tick(SupplementListRow, Bool)
        case edit(FormEdit)

        var renames: Bool { if case .rename = self { true } else { false } }
    }

    /// A change and the screen it was made on.
    struct Ask: Equatable {
        let change: Change
        let seen: RecordStore.Screen
    }

    enum State: Equatable {
        case editing(message: String?)
        /// The first is being saved. A rename claims its place before its name is looked up.
        case saving(Ask, waiting: [Ask], message: String?)

        /// Ticks wait on another tick. One made during a rename is taken and saved after it.
        var busy: Bool {
            if case .saving(let first, let waiting, _) = self { ([first] + waiting).contains { !$0.change.renames } } else { false }
        }
        var message: String? {
            switch self {
            case .editing(let words), .saving(_, _, let words): words
            }
        }
    }

    enum Event {
        case asked(Ask)
        /// The engine's words when it refused.
        case landed(refusal: String?)
        case wordsStale
    }

    private(set) var state: State = .editing(message: nil)

    nonisolated static func transition(_ state: State, _ event: Event) -> State {
        switch (state, event) {
        case (.editing, .asked(let ask)): return .saving(ask, waiting: [], message: nil)
        case (.saving(let first, let waiting, let words), .asked(let ask)):
            // Done and then leaving the box ask for the same rename twice.
            if ask == first || waiting.contains(ask) || (state.busy && !ask.change.renames) { return state }
            return .saving(first, waiting: waiting + [ask], message: words)
        case (.saving(_, let waiting, let words), .landed(let refusal)):
            guard let next = waiting.first else { return .editing(message: refusal ?? words) }
            return .saving(next, waiting: Array(waiting.dropFirst()), message: refusal ?? words)
        case (.editing, .wordsStale): return .editing(message: nil)
        case (.saving(let first, let waiting, _), .wordsStale): return .saving(first, waiting: waiting, message: nil)
        case (.editing, .landed): return state
        }
    }

    func send(_ event: Event) { state = Self.transition(state, event) }

    /// `save` answers nil when there was nothing to save.
    func submit(_ ask: Ask, save: @escaping (Change, RecordStore.Screen) async -> RecordStore.ApplyResult?) {
        let idle = if case .editing = state { true } else { false }
        send(.asked(ask))
        guard idle else { return }
        Task {
            while case .saving(let next, _, _) = state {
                let result = await save(next.change, next.seen)
                if case .refused(let words, _) = result { send(.landed(refusal: words)) } else { send(.landed(refusal: nil)) }
            }
        }
    }
}
