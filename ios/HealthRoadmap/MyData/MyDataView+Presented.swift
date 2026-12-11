import SwiftUI

/// What My health has up, as one named state (US-73 AC27): a sheet, the refusal alert, Add blood
/// test's pick on its way to its entry sheet, or a picker's edit landing. Changed only through
/// `transition`; the view's sheet and alert bindings are read from it.
extension MyDataView {
    /// A sheet that carries no data. A new one is one case here and its `.sheet` in the view.
    enum Plain: Hashable { case sync, settings, labs }

    /// What a close names: a binding set to nil closes only what it drew.
    enum Shown: Hashable {
        case sheet(Plain), entry, addingTest, refusal
    }

    enum Presented {
        case none
        case sheet(Plain)
        /// The entry sheet, for this value (`Entry`).
        case entry(Entry)
        /// "Add blood test", and the test picked in it (round 7).
        case addingTest(PickedTest?)
        /// Add blood test has gone with a pick: its entry sheet opens next (`handedOff`).
        case handingOff(PickedTest)
        case refusal(String)
        /// A picker's edit is landing: the pickers wait, so a quick change back is never lost.
        case picking

        /// What a binding draws, if anything.
        var shown: Shown? {
            switch self {
            case .sheet(let plain): .sheet(plain)
            case .entry: .entry
            case .addingTest: .addingTest
            case .refusal: .refusal
            case .none, .handingOff, .picking: nil
            }
        }

        /// One of this screen's sheets or its alert is up: the tour's cover (`tourList`). A pick on its
        /// way to its entry sheet and a picker's edit landing are not.
        var sheetUp: Bool { shown != nil }

        var isPicking: Bool { if case .picking = self { true } else { false } }
    }

    enum Event {
        /// A button, the tour or a refused save asks for a sheet or the alert; dropped while anything is up.
        case show(Presented)
        /// A test picked in Add blood test, kept until it has gone.
        case picked(PickedTest)
        /// SwiftUI closed what `Shown` names.
        case closed(Shown)
        /// Add blood test's close has run: its pick's entry, or nil when the test is gone.
        case handedOff(Entry?)
        case pickStarted
        /// A picker's edit landed, refused with these words or not.
        case pickLanded(refusal: String?)
    }

    nonisolated static func transition(_ state: Presented, _ event: Event) -> Presented {
        switch (state, event) {
        case (.none, .show(let next)): next
        case (.addingTest, .picked(let pick)): .addingTest(pick)
        case (.addingTest(let pick), .closed(.addingTest)): pick.map(Presented.handingOff) ?? .none
        case (_, .closed(let shown)) where state.shown == shown: .none
        case (.handingOff, .handedOff(let entry)): entry.map(Presented.entry) ?? .none
        case (.none, .pickStarted): .picking
        case (.picking, .pickLanded(let refusal)): refusal.map(Presented.refusal) ?? .none
        default: state
        }
    }

    func send(_ event: Event) { presented = Self.transition(presented, event) }

    /// A plain sheet's, or Add blood test's, `isPresented`, read from the one state.
    func showing(_ shown: Shown) -> Binding<Bool> {
        Binding(get: { presented.shown == shown }, set: { if !$0 { send(.closed(shown)) } })
    }

    var entryShown: Binding<Entry?> {
        Binding(get: { if case .entry(let entry) = presented { entry } else { nil } },
                set: { if $0 == nil { send(.closed(.entry)) } })
    }

    var refusalShown: Binding<String?> {
        Binding(get: { if case .refusal(let words) = presented { words } else { nil } },
                set: { if $0 == nil { send(.closed(.refusal)) } })
    }
}
