import SwiftUI

/// Never ask to replace empty rows.
protocol SheetHeld: Equatable { var isEmpty: Bool { get } }
extension Array: SheetHeld where Element: Equatable {}

@MainActor
enum SheetSave {
    enum State<Held: SheetHeld>: Equatable {
        case editing(message: String?)
        case saving
        /// Keep the refusal's words in case the day's rows cannot be read.
        case findingRows(words: String)
        case asking(Held)
        /// Dismissal can land before “Replace it”. Keep the rows so a late tap
        /// still counts only for those rows and only until the next edit, unit choice or save.
        case declined(Held)
        case done

        /// Save, Cancel and swipe-down wait.
        var busy: Bool {
            switch self {
            case .saving, .findingRows: true
            default: false
            }
        }
        var message: String? { if case .editing(let words) = self { words } else { nil } }
        var held: Held? { if case .asking(let held) = self { held } else { nil } }
    }

    enum Asks<Held> {
        case never
        case findRows
        case holding((String) -> Held)
    }

    enum Event<Held: SheetHeld> {
        /// Claim the save in the same turn as the tap so a second tap sees saving.
        case tapped
        /// Set `closes` to false if a successful save leaves the screen open.
        case landed(RecordStore.ApplyResult, closes: Bool, asks: Asks<Held>)
        case rowsFound(Held?)
        /// Only “Replace it” sends this, with the rows its dialog showed.
        case confirmed(Held)
        case declined
        /// A page asks before a save the user began there.
        case asked(Held)
        /// The user typed or dismissed the alert showing the engine's words.
        case wordsStale
        case unitChosen
        case unitLanded(String?)
    }

    enum NoHeld: SheetHeld { var isEmpty: Bool { true } }

    nonisolated static func transition<Held>(_ state: State<Held>, _ event: Event<Held>) -> State<Held> {
        switch (state, event) {
        case (.editing, .tapped), (.editing, .unitChosen), (.declined, .tapped), (.declined, .unitChosen): return .saving
        case (.asking(let held), .confirmed(let shown)) where held == shown, (.declined(let held), .confirmed(let shown)) where held == shown: return .saving
        case (.editing, .asked(let held)), (.declined, .asked(let held)): return .asking(held)
        case (.editing, .wordsStale), (.declined, .wordsStale): return .editing(message: nil)
        case (.asking(let held), .declined): return .declined(held)
        case (.saving, .landed(.saved, let closes, _)): return closes ? .done : .editing(message: nil)
        case (.saving, .landed(.refused(let words, let row), _, let asks)):
            guard let row else { return .editing(message: words) }
            switch asks {
            case .never: return .editing(message: words)
            case .findRows: return .findingRows(words: words)
            case .holding(let hold): return asking(hold(row), else: words)
            }
        case (.saving, .unitLanded(let words)): return .editing(message: words)
        case (.findingRows(let words), .rowsFound(let held)): return asking(held, else: words)
        default: return state
        }
    }

    private nonisolated static func asking<Held>(_ held: Held?, else words: String) -> State<Held> {
        if let held, !held.isEmpty { .asking(held) } else { .editing(message: words) }
    }

    /// Start the save only when this returns true.
    @discardableResult
    static func send<Held>(_ state: inout State<Held>, _ event: Event<Held>) -> Bool {
        let was = state
        state = transition(was, event)
        return state == .saving && was != .saving
    }

    static func submit(_ state: Binding<State<NoHeld>>, dismiss: @escaping () -> Void, _ save: @escaping () async -> RecordStore.ApplyResult) {
        guard send(&state.wrappedValue, .tapped) else { return }
        Task {
            let result = await save()
            send(&state.wrappedValue, .landed(result, closes: true, asks: .never))
            if state.wrappedValue == .done { dismiss() }
        }
    }
}

extension View {
    func refusalAlert(_ refusal: Binding<String?>) -> some View { messageAlert("Not saved", refusal) }
}
