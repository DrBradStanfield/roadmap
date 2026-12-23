/// Change the row only through `transition`.
enum FormFieldAsk: Equatable {
    case idle
    case asking(Sheet)
    /// The menu waits for the answer to save so a quick change back is never lost.
    case answering
    /// Why a menu answer was not saved, in the engine's words.
    case refused(String)

    enum Sheet: String, Identifiable {
        case month, number
        var id: String { rawValue }
    }

    enum Event: Equatable {
        case ask(Sheet)
        case closed
        case pick
        /// nil means saved.
        case answered(refusal: String?)
        case dismissed
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (.idle, .ask(let sheet)): .asking(sheet)
        case (.asking, .closed), (.refused, .dismissed): .idle
        case (.idle, .pick): .answering
        case (.answering, .answered(let refusal)): refusal.map { .refused($0) } ?? .idle
        default: state
        }
    }

    var sheet: Sheet? { if case .asking(let sheet) = self { sheet } else { nil } }
    var refusal: String? { if case .refused(let words) = self { words } else { nil } }
}
