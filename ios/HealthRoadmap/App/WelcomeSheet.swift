extension WelcomeConnect {
    /// WelcomeView changes the sheet only through `transition`.
    enum Sheet: Equatable {
        case closed
        /// `message` is a connect error shown in the sheet's alert.
        case shown(message: String?)

        var isShown: Bool { self != .closed }

        var message: String? {
            if case .shown(let message) = self { return message }
            return nil
        }
    }

    enum SheetEvent {
        /// A tap or a phase change.
        case flow(Event)
        /// Clearing a shown connect error signals alert dismissal.
        case message(String?)
        /// Cancel or swipe the sheet away.
        case close
    }

    /// Run the effect after applying the new sheet state.
    enum Effect: Equatable {
        /// Start onboarding on the phone's record.
        case start
        /// The cloud record is already open.
        case connected
        /// Open the cloud record (single-flight in CloudSync).
        case open
        case nothing
    }

    static func transition(_ sheet: Sheet, _ event: SheetEvent, phase: Phase) -> (sheet: Sheet, effect: Effect) {
        switch event {
        case .close:
            return (.closed, .nothing)
        case .message(let new):
            // A late connect error must never show out of context when the sheet reopens.
            guard case .shown(let old) = sheet else { return (.closed, .nothing) }
            if old != nil, new == nil { return transition(.shown(message: nil), .flow(.alertDismissed), phase: phase) }
            return (.shown(message: new), .nothing)
        case .flow(let flow):
            let opened: Sheet = sheet.isShown ? sheet : .shown(message: nil)
            switch decide(flow, phase: phase, sheetShown: sheet.isShown, alertShown: sheet.message != nil) {
            case .start: return (sheet, .start)
            case .goOn: return (.closed, .connected)
            case .showSheet: return (opened, .nothing)
            case .showSheetAndOpen: return (opened, .open)
            case .open: return (sheet, .open)
            case .nothing: return (sheet, .nothing)
            }
        }
    }
}
