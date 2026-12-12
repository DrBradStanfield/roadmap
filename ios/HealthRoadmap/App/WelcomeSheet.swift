/// The welcome screen's cloud sheet as one state: closed, or shown with the connect error its
/// alert holds (US-25 AC11j, US-54 AC2). WelcomeView changes it only through `transition`,
/// which also names the work to run; `decide` still rules the taps and phase changes.
extension WelcomeConnect {
    enum Sheet: Equatable {
        case closed
        /// The sheet is up; `message` is a connect error its alert shows.
        case shown(message: String?)

        var isShown: Bool { self != .closed }

        var message: String? {
            if case .shown(let message) = self { return message }
            return nil
        }
    }

    enum SheetEvent {
        /// A tap or a phase change, ruled by `decide`.
        case flow(Event)
        /// A connect row set or cleared its error; clearing it is the alert's dismissal.
        case message(String?)
        /// Cancel, or the sheet swiped away.
        case close
    }

    /// The work the view runs after it takes the new state.
    enum Effect: Equatable {
        /// The questions, on the phone's record.
        case start
        /// The cloud record is open: go on.
        case connected
        /// Open the cloud record (single-flight in CloudSync).
        case open
        case nothing
    }

    /// A connect error that lands with the sheet closed is dropped, so it never shows later,
    /// out of context; opening or closing the sheet clears any error it held.
    static func transition(_ sheet: Sheet, _ event: SheetEvent, phase: Phase) -> (sheet: Sheet, effect: Effect) {
        switch event {
        case .close:
            return (.closed, .nothing)
        case .message(let new):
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
