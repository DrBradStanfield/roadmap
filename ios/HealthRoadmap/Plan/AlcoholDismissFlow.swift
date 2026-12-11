/// The reduce-alcohol card's Dismiss as one state (US-60 AC3, AC7): idle, asking the question,
/// or telling why the card stays after "I still drink". SuggestionRow changes it only through
/// `transition`. Each choice carries its own save, so the dialog's choice and its close may
/// arrive in either order.
enum AlcoholDismissFlow {
    case idle
    /// The dialog is up; `save` records the answer against the screen seen at the tap.
    case asking(save: (MyData.Alcohol) -> Void)
    /// "I still drink"'s line, shown in an alert once the dialog closes.
    case telling(String)

    enum Event {
        /// Dismiss tapped: the question's save for this screen.
        case tap(save: (MyData.Alcohol) -> Void)
        /// A dialog choice, with the line "I still drink" shows.
        case choose(AlcoholQuestion.Action, stillDrinks: String)
        /// The dialog closed: cancelled, or after a choice.
        case dialogClosed
        /// The person closed "I still drink"'s alert.
        case alertClosed
    }

    /// The next state, and the answer to save, if any.
    static func transition(_ state: Self, _ event: Event) -> (state: Self, saves: MyData.Alcohol?) {
        switch (state, event) {
        case (.idle, .tap(let save)): return (.asking(save: save), nil)
        case (_, .tap): return (state, nil)
        case (_, .choose(.save(let answer), _)): return (.idle, answer)
        case (_, .choose(.explain, let line)): return (.telling(line), nil)
        case (.asking, .dialogClosed): return (.idle, nil)
        case (_, .dialogClosed): return (state, nil)
        case (.telling, .alertClosed): return (.idle, nil)
        case (_, .alertClosed): return (state, nil)
        }
    }

    /// The open question's save, so its dialog's arrow points at this Dismiss.
    var asking: ((MyData.Alcohol) -> Void)? {
        if case .asking(let save) = self { return save }
        return nil
    }

    var telling: String? {
        if case .telling(let line) = self { return line }
        return nil
    }
}
