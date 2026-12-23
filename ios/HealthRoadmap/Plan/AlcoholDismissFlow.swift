// The dialog's choice and its close may arrive in either order.
// Each choice must keep its own save because closing clears asking.
enum AlcoholDismissFlow {
    case idle
    // save records the answer against the screen seen at the tap.
    case asking(save: (MyData.Alcohol) -> Void)
    // The alert explaining why the card stays after "I still drink".
    case telling(String)

    enum Event {
        case tap(save: (MyData.Alcohol) -> Void)
        case choose(AlcoholQuestion.Action, stillDrinks: String)
        case dialogClosed
        case alertClosed
    }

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

    // The open question's save anchors the dialog to the Dismiss button that was tapped.
    var asking: ((MyData.Alcohol) -> Void)? {
        if case .asking(let save) = self { return save }
        return nil
    }

    var telling: String? {
        if case .telling(let line) = self { return line }
        return nil
    }
}
