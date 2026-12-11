/// A form question's row (US-25 AC21e): one named state, changed only by `transition`. A month or
/// a number asks in a sheet; a menu answer lands while the menu waits, so a quick change back is
/// never lost; a refused answer shows the engine's words until they are dismissed. A row is one
/// kind of question, so it is never asking and answering at once. An event a state does not list
/// leaves it as it is.
enum FormFieldAsk: Equatable {
    case idle
    case asking(Sheet)
    /// A menu answer is landing: the menu waits.
    case answering
    /// Why a menu answer was not saved, in the engine's words.
    case refused(String)

    enum Sheet: String, Identifiable {
        case month, number
        var id: String { rawValue }
    }

    enum Event: Equatable {
        case ask(Sheet)
        /// The answer sheet closed.
        case closed
        /// A new menu answer was picked.
        case pick
        /// The menu answer landed: saved (nil), or refused with the engine's words.
        case answered(refusal: String?)
        /// The refusal's alert was dismissed.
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
