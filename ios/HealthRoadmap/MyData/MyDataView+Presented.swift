import SwiftUI

extension MyDataView {
    enum Plain: Hashable { case sync, settings, labs, addSupplement }

    /// A binding set to nil closes only what it drew.
    enum Shown: Hashable {
        case sheet(Plain), entry, screening, supplement, medicine, questionCard, addingTest, inboxReview, inboxQuestion, refusal
    }

    enum Up {
        case none
        case sheet(Plain)
        case entry(Entry)
        /// A screening's id.
        case screening(String)
        case supplement(SupplementsView.Row)
        case medicine(MyData.MedicineRow)
        case questionCard(QuestionCard)
        case addingTest(PickedTest?)
        case inboxReview(Inbox.Review)
        case inboxQuestion(InboxConsent)
        /// Add blood test closed with a pick. Its entry opens next if the test still exists.
        case handingOff(PickedTest)
        /// The engine's words for the alert.
        case refusal(String)

        var shown: Shown? {
            switch self {
            case .sheet(let plain): .sheet(plain)
            case .entry: .entry
            case .screening: .screening
            case .supplement: .supplement
            case .medicine: .medicine
            case .questionCard: .questionCard
            case .addingTest: .addingTest
            case .inboxReview: .inboxReview
            case .inboxQuestion: .inboxQuestion
            case .refusal: .refusal
            case .none, .handingOff: nil
            }
        }
    }

    /// Change only through transition. A picker save in flight is separate.
    struct Presented {
        var up = Up.none
        /// Refusal waiting until nothing is up. A later one replaces it.
        var held: String?

        /// The tour counts alerts and held refusals, but not a pick in transit alone.
        var sheetUp: Bool { up.shown != nil || held != nil }

        /// Nothing is up, waiting or changing hands.
        var idle: Bool { if case .none = up { held == nil } else { false } }
    }

    enum Event {
        case show(Up)
        case refused(String)
        case picked(PickedTest)
        case closed(Shown)
        /// A sheet's onDismiss ran.
        case gone
        /// Add blood test's onDismiss ran. The entry is nil when there was no pick or the test is gone.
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
        case (.none, .gone), (.none, .handedOff): next = released(next)
        case (.handingOff, .handedOff(let entry)):
            next.up = entry.map(Up.entry) ?? .none
            next = released(next)
        default: break
        }
        return next
    }

    private nonisolated static func released(_ state: Presented) -> Presented {
        guard case .none = state.up, let held = state.held else { return state }
        return Presented(up: .refusal(held))
    }

    func send(_ event: Event) { presented = Self.transition(presented, event) }

    func gone(asksOffer: Bool) {
        send(.gone)
        sheetClosed(asksOffer: asksOffer)
    }

    func showing(_ shown: Shown) -> Binding<Bool> {
        Binding(get: { presented.up.shown == shown }, set: { if !$0 { send(.closed(shown)) } })
    }

    /// The person tapped Review a moment ago. If something else is up by now, the results wait.
    func inboxReviewChanged() {
        guard let review = inbox?.review else { return send(.closed(.inboxReview)) }
        if case .none = presented.up, tour?.presenting() != true { send(.show(.inboxReview(review))) } else { inbox?.finish(review, .closed) }
    }

    /// My health asks by itself. Settings asks after its own switch, which stays off until the answer.
    var inboxQuestion: InboxConsent? {
        guard let view = inbox?.view, view.ask, view.settings.checked == (layout == .health) else { return nil }
        return view.consent
    }

    /// Not now and a swipe both answer no. Agree has already closed the question.
    var inboxQuestionShown: Binding<InboxConsent?> {
        Binding(get: { if case .inboxQuestion(let consent) = presented.up { consent } else { nil } }, set: {
            guard $0 == nil, case .inboxQuestion = presented.up else { return }
            send(.closed(.inboxQuestion))
            Task { await inbox?.run(.off) }
        })
    }

    var entryShown: Binding<Entry?> {
        Binding(get: { if case .entry(let entry) = presented.up { entry } else { nil } },
                set: { if $0 == nil { send(.closed(.entry)) } })
    }

    func shown<Item: Identifiable>(_ shown: Shown, _ item: @escaping (Up) -> Item?) -> Binding<Item?> {
        Binding(get: { item(presented.up) }, set: { if $0 == nil { send(.closed(shown)) } })
    }

    var screeningShown: Binding<ScreeningShown?> {
        shown(.screening) { if case .screening(let id) = $0 { ScreeningShown(id: id) } else { nil } }
    }

    struct ScreeningShown: Identifiable { let id: String }

    var refusalShown: Binding<String?> {
        Binding(get: { if case .refusal(let words) = presented.up { words } else { nil } },
                set: { if $0 == nil { send(.closed(.refusal)) } })
    }
}
