import SwiftUI

/// What My health has up, as one named state (US-73 AC16): a sheet, the refusal alert, or Add blood test's pick
/// on its way to its entry sheet, with a refusal that came while a sheet was up held until it has gone. Changed
/// only through `transition`; the view's sheet and alert bindings are read from it. A picker's save in flight is
/// not a presentation: it is `picking`, beside any sheet.
extension MyDataView {
    /// A sheet that carries no data. A new one is one case here and its `.sheet` in the view.
    /// `healthRecords`: Add medical records opened at Apple Health's page, from Settings (US-72 AC20).
    enum Plain: Hashable { case sync, settings, labs, addSupplement, healthRecords }

    /// What a close names: a binding set to nil closes only what it drew.
    enum Shown: Hashable {
        case sheet(Plain), entry, screening, supplement, medicine, questionCard, addingTest, refusal
    }

    /// The one thing up.
    enum Up {
        case none
        case sheet(Plain)
        /// The entry sheet, for this value (`Entry`).
        case entry(Entry)
        /// The sheets a row of the list opens, held here and drawn outside the list (US-73 AC17): a screening's, by
        /// its id (`ScreeningSheet`); a supplement's (`SupplementSheet`); a medicine's (`MedicineSheet`); a question card.
        case screening(String)
        case supplement(SupplementsView.Row)
        case medicine(MyData.MedicineRow)
        case questionCard(QuestionCard)
        /// "Add blood test", and the test picked in it (round 7).
        case addingTest(PickedTest?)
        /// Add blood test has gone with a pick: its entry sheet opens next (`handedOff`).
        case handingOff(PickedTest)
        /// The refusal alert, with the engine's words.
        case refusal(String)

        /// What a binding draws, if anything.
        var shown: Shown? {
            switch self {
            case .sheet(let plain): .sheet(plain)
            case .entry: .entry
            case .screening: .screening
            case .supplement: .supplement
            case .medicine: .medicine
            case .questionCard: .questionCard
            case .addingTest: .addingTest
            case .refusal: .refusal
            case .none, .handingOff: nil
            }
        }
    }

    struct Presented {
        var up = Up.none
        /// A refusal that came while a sheet was up: the alert shows it once that sheet has gone. One is held;
        /// a later one replaces it.
        var held: String?

        /// One of this screen's sheets or its alert is up, or a refusal waits to show: the tour's cover
        /// (`tourList`). A pick on its way to its entry sheet alone is not.
        var sheetUp: Bool { up.shown != nil || held != nil }
    }

    enum Event {
        /// A button or the tour asks for a sheet; dropped while anything is up.
        case show(Up)
        /// A save was refused with these words: the alert shows them now, or once the sheet up has gone.
        case refused(String)
        /// A test picked in Add blood test, kept until it has gone.
        case picked(PickedTest)
        /// SwiftUI closed what `Shown` names.
        case closed(Shown)
        /// A sheet's close has run (its onDismiss): a held refusal shows.
        case gone
        /// Add blood test's close has run: its pick's entry, or nil when there was none or the test is gone. With
        /// nothing up, a held refusal shows, as on `gone`.
        case handedOff(Entry?)
    }

    nonisolated static func transition(_ state: Presented, _ event: Event) -> Presented {
        var next = state
        switch (state.up, event) {
        case (.none, .show(let up)): next.up = up
        case (.none, .refused(let words)), (.refusal, .refused(let words)): next = Presented(up: .refusal(words))
        case (_, .refused(let words)): next.held = words
        case (.addingTest, .picked(let pick)): next.up = .addingTest(pick)
        case (.addingTest(let pick), .closed(.addingTest)): next.up = pick.map(Up.handingOff) ?? .none
        case (let up, .closed(let shown)) where up.shown == shown: next.up = .none
        // A sheet's close has run with nothing up: Add blood test's without a pick, as every other sheet's.
        case (.none, .gone), (.none, .handedOff): next = released(next)
        case (.handingOff, .handedOff(let entry)):
            next.up = entry.map(Up.entry) ?? .none
            next = released(next)
        default: break
        }
        return next
    }

    /// With nothing up, a held refusal shows.
    private nonisolated static func released(_ state: Presented) -> Presented {
        guard case .none = state.up, let held = state.held else { return state }
        return Presented(up: .refusal(held))
    }

    func send(_ event: Event) { presented = Self.transition(presented, event) }

    /// A sheet's onDismiss: a held refusal shows, then RootView hears the close (SheetClosed.swift).
    func gone(asksOffer: Bool) {
        send(.gone)
        sheetClosed(asksOffer: asksOffer)
    }

    /// A plain sheet's, or Add blood test's, `isPresented`, read from the one state.
    func showing(_ shown: Shown) -> Binding<Bool> {
        Binding(get: { presented.up.shown == shown }, set: { if !$0 { send(.closed(shown)) } })
    }

    var entryShown: Binding<Entry?> {
        Binding(get: { if case .entry(let entry) = presented.up { entry } else { nil } },
                set: { if $0 == nil { send(.closed(.entry)) } })
    }

    /// A row's sheet's item, read from the one state; SwiftUI's close clears only that sheet.
    func shown<Item: Identifiable>(_ shown: Shown, _ item: @escaping (Up) -> Item?) -> Binding<Item?> {
        Binding(get: { item(presented.up) }, set: { if $0 == nil { send(.closed(shown)) } })
    }

    var screeningShown: Binding<ScreeningShown?> {
        shown(.screening) { if case .screening(let id) = $0 { ScreeningShown(id: id) } else { nil } }
    }

    /// The screening sheet's item.
    struct ScreeningShown: Identifiable { let id: String }

    var refusalShown: Binding<String?> {
        Binding(get: { if case .refusal(let words) = presented.up { words } else { nil } },
                set: { if $0 == nil { send(.closed(.refusal)) } })
    }
}
