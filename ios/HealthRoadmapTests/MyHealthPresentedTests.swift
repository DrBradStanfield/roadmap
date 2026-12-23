import XCTest
@testable import HealthRoadmap

final class MyHealthPresentedTests: XCTestCase {
    typealias P = MyDataView.Presented
    typealias U = MyDataView.Up
    typealias E = MyDataView.Event

    private static let screen = RecordStore.Screen(erase: nil, epoch: nil, erasures: 0, units: "si", choices: "", lpaUnit: "mg/dL")
    private static let ferritin = MyDataView.PickedTest(pick: .named("Ferritin", units: ["ug/L"]), seen: screen)
    private static let iron = MyDataView.PickedTest(pick: .named("Iron", units: ["umol/L"]), seen: screen)
    private static let height = MyDataView.Entry.height(screen)
    private static let creatine = SupplementsView.Row(key: "creatine", name: "Creatine", dose: nil, unit: nil, startedDay: "2026-12-01")
    private static let statin = MyData.MedicineRow(key: "statin", topic: "cholesterol", label: "Statin", status: nil, summary: nil,
                                                   drug: nil, dose: nil, choices: [], typedDose: false)
    private static let consent = InboxConsent(title: "A question?", paragraphs: [], accept: "Agree", cancel: "Not now")
    private static let card = QuestionCard(id: "weight-sugar", label: "A question", lead: "A lead.", sections: [], sources: [])

    private func name(_ state: P) -> String {
        name(state.up) + (state.held.map { "+held:\($0)" } ?? "")
    }

    private func name(_ up: U) -> String {
        switch up {
        case .none: "none"
        case .sheet(let plain): "\(plain)"
        case .entry(let entry): "entry.\(entry.id)"
        case .screening(let id): "screening.\(id)"
        case .supplement(let row): "supplement.\(row.id)"
        case .medicine(let row): "medicine.\(row.id)"
        case .questionCard(let card): "card.\(card.id)"
        case .addingTest(let pick): "addingTest" + (pick.map { ".\(test($0))" } ?? "")
        case .inboxReview: "inboxReview"
        case .inboxQuestion: "question"
        case .handingOff(let pick): "handingOff.\(test(pick))"
        case .refusal(let words): "refusal:\(words)"
        }
    }

    private func test(_ pick: MyDataView.PickedTest) -> String {
        if case .named(let name, _) = pick.pick { name } else { "row" }
    }

    private static let ups: [U] = [.none, .sheet(.sync), .sheet(.settings), .sheet(.labs), .entry(height),
                                   .screening("colorectal"), .supplement(creatine), .sheet(.addSupplement), .medicine(statin),
                                   .questionCard(card), .inboxQuestion(consent), .addingTest(nil), .addingTest(ferritin), .handingOff(ferritin), .refusal("Up")]
    private static let states: [P] = ups.flatMap { [P(up: $0), P(up: $0, held: "Held")] }
    private static let events: [(String, E)] = [
        ("show.sync", .show(.sheet(.sync))), ("show.settings", .show(.sheet(.settings))), ("show.labs", .show(.sheet(.labs))),
        ("show.entry", .show(.entry(height))), ("show.screening", .show(.screening("colorectal"))),
        ("show.supplement", .show(.supplement(creatine))), ("show.addSupplement", .show(.sheet(.addSupplement))),
        ("show.medicine", .show(.medicine(statin))), ("show.card", .show(.questionCard(card))),
        ("show.addingTest", .show(.addingTest(nil))), ("show.question", .show(.inboxQuestion(consent))), ("closed.question", .closed(.inboxQuestion)),
        ("refused", .refused("New")), ("picked.Iron", .picked(iron)),
        ("closed.sync", .closed(.sheet(.sync))), ("closed.settings", .closed(.sheet(.settings))), ("closed.labs", .closed(.sheet(.labs))),
        ("closed.entry", .closed(.entry)), ("closed.screening", .closed(.screening)),
        ("closed.supplement", .closed(.supplement)), ("closed.addSupplement", .closed(.sheet(.addSupplement))),
        ("closed.medicine", .closed(.medicine)), ("closed.card", .closed(.questionCard)), ("closed.addingTest", .closed(.addingTest)), ("closed.refusal", .closed(.refusal)),
        ("gone", .gone), ("handedOff.entry", .handedOff(height)), ("handedOff.nil", .handedOff(nil)),
    ]

    private static let changes: [String: String] = [
        "none x show.sync": "sync", "none x show.settings": "settings", "none x show.labs": "labs",
        "none x show.entry": "entry.height", "none x show.screening": "screening.colorectal", "none x show.addingTest": "addingTest", "none x refused": "refusal:New",
        "none+held:Held x show.sync": "sync+held:Held", "none+held:Held x show.settings": "settings+held:Held",
        "none+held:Held x show.labs": "labs+held:Held", "none+held:Held x show.entry": "entry.height+held:Held",
        "none+held:Held x show.screening": "screening.colorectal+held:Held",
        "none x show.supplement": "supplement.creatine", "none x show.addSupplement": "addSupplement",
        "none x show.medicine": "medicine.statin", "none x show.card": "card.weight-sugar",
        "none+held:Held x show.supplement": "supplement.creatine+held:Held", "none+held:Held x show.addSupplement": "addSupplement+held:Held",
        "none+held:Held x show.medicine": "medicine.statin+held:Held", "none+held:Held x show.card": "card.weight-sugar+held:Held",
        "none+held:Held x show.addingTest": "addingTest+held:Held", "none+held:Held x refused": "refusal:New",
        "none+held:Held x gone": "refusal:Held",
        "none+held:Held x handedOff.nil": "refusal:Held", "none+held:Held x handedOff.entry": "refusal:Held",
        "sync x refused": "sync+held:New", "sync x closed.sync": "none",
        "sync+held:Held x refused": "sync+held:New", "sync+held:Held x closed.sync": "none+held:Held",
        "settings x refused": "settings+held:New", "settings x closed.settings": "none",
        "settings+held:Held x refused": "settings+held:New", "settings+held:Held x closed.settings": "none+held:Held",
        "labs x refused": "labs+held:New", "labs x closed.labs": "none",
        "labs+held:Held x refused": "labs+held:New", "labs+held:Held x closed.labs": "none+held:Held",
        "entry.height x refused": "entry.height+held:New", "entry.height x closed.entry": "none",
        "entry.height+held:Held x refused": "entry.height+held:New", "entry.height+held:Held x closed.entry": "none+held:Held",
        "screening.colorectal x refused": "screening.colorectal+held:New", "screening.colorectal x closed.screening": "none",
        "screening.colorectal+held:Held x refused": "screening.colorectal+held:New",
        "screening.colorectal+held:Held x closed.screening": "none+held:Held",
        "supplement.creatine x refused": "supplement.creatine+held:New", "supplement.creatine x closed.supplement": "none",
        "supplement.creatine+held:Held x refused": "supplement.creatine+held:New",
        "supplement.creatine+held:Held x closed.supplement": "none+held:Held",
        "addSupplement x refused": "addSupplement+held:New", "addSupplement x closed.addSupplement": "none",
        "addSupplement+held:Held x refused": "addSupplement+held:New", "addSupplement+held:Held x closed.addSupplement": "none+held:Held",
        "medicine.statin x refused": "medicine.statin+held:New", "medicine.statin x closed.medicine": "none",
        "medicine.statin+held:Held x refused": "medicine.statin+held:New", "medicine.statin+held:Held x closed.medicine": "none+held:Held",
        "card.weight-sugar x refused": "card.weight-sugar+held:New", "card.weight-sugar x closed.card": "none",
        "card.weight-sugar+held:Held x refused": "card.weight-sugar+held:New", "card.weight-sugar+held:Held x closed.card": "none+held:Held",
        "none x show.question": "question", "none+held:Held x show.question": "question+held:Held",
        "question x refused": "question+held:New", "question x closed.question": "none",
        "question+held:Held x refused": "question+held:New", "question+held:Held x closed.question": "none+held:Held",
        "addingTest x refused": "addingTest+held:New", "addingTest x picked.Iron": "addingTest.Iron",
        "addingTest x closed.addingTest": "none",
        "addingTest+held:Held x refused": "addingTest+held:New", "addingTest+held:Held x picked.Iron": "addingTest.Iron+held:Held",
        "addingTest+held:Held x closed.addingTest": "none+held:Held",
        "addingTest.Ferritin x refused": "addingTest.Ferritin+held:New", "addingTest.Ferritin x picked.Iron": "addingTest.Iron",
        "addingTest.Ferritin x closed.addingTest": "handingOff.Ferritin",
        "addingTest.Ferritin+held:Held x refused": "addingTest.Ferritin+held:New",
        "addingTest.Ferritin+held:Held x picked.Iron": "addingTest.Iron+held:Held",
        "addingTest.Ferritin+held:Held x closed.addingTest": "handingOff.Ferritin+held:Held",
        "handingOff.Ferritin x refused": "handingOff.Ferritin+held:New",
        "handingOff.Ferritin x handedOff.entry": "entry.height", "handingOff.Ferritin x handedOff.nil": "none",
        "handingOff.Ferritin+held:Held x refused": "handingOff.Ferritin+held:New",
        "handingOff.Ferritin+held:Held x handedOff.entry": "entry.height+held:Held",
        "handingOff.Ferritin+held:Held x handedOff.nil": "refusal:Held",
        "refusal:Up x refused": "refusal:New", "refusal:Up x closed.refusal": "none",
        "refusal:Up+held:Held x refused": "refusal:New", "refusal:Up+held:Held x closed.refusal": "none+held:Held",
    ]

    func testEveryStateAgainstEveryEvent_US73_AC16() {
        var used = Set<String>()
        for state in Self.states {
            for (label, event) in Self.events {
                let cell = "\(name(state)) x \(label)"
                let want = Self.changes[cell] ?? name(state)
                if Self.changes[cell] != nil { used.insert(cell) }
                XCTAssertEqual(name(MyDataView.transition(state, event)), want, cell)
            }
        }
        XCTAssertEqual(Set(Self.changes.keys).subtracting(used), [], "every written cell is in the grid")
    }

    // A picker's save in flight is not a presentation.
    func testHeightOpensWhileAPickSaves_US73_AC16() {
        XCTAssertEqual(name(MyDataView.transition(P(), .show(.entry(Self.height)))), "entry.height")
        XCTAssertTrue(MyDataView.transition(P(), .show(.entry(Self.height))).sheetUp)
    }

    func testARefusalWhileASheetIsUpShowsWhenItHasGone_US73_AC16() {
        let words = "Not saved: the record changed. Try again."
        var state = MyDataView.transition(P(up: .entry(Self.height)), .refused("Older"))
        state = MyDataView.transition(state, .refused(words))
        XCTAssertEqual(name(state), "entry.height+held:\(words)", "held behind the sheet, the later one kept")
        state = MyDataView.transition(state, .closed(.entry))
        XCTAssertEqual(name(state), "none+held:\(words)", "the sheet is closing")
        state = MyDataView.transition(state, .gone)
        guard case .refusal(let shown) = state.up else { return XCTFail("the alert shows once the sheet has gone") }
        XCTAssertEqual(shown, words, "the engine's words, unchanged")
    }

    func testARefusalBehindAddBloodTestShowsWhenItClosesWithoutAPick_US73_AC16() {
        var state = MyDataView.transition(P(up: .addingTest(nil)), .refused("Held"))
        state = MyDataView.transition(state, .closed(.addingTest))
        state = MyDataView.transition(state, .handedOff(nil))
        XCTAssertEqual(name(state), "refusal:Held", "the alert shows, in the engine's words")
        XCTAssertNil(state.held)
    }

    // A sheet's onDismiss may come after other events. Add blood test hands off an entry or nil.
    func testNoRefusalIsStrandedOverRandomEventOrders_US73_AC16() {
        var rng = SplitMix(seed: 0x73AC16)
        let asks: [E] = [.show(.sheet(.sync)), .show(.sheet(.settings)), .show(.sheet(.labs)), .show(.entry(Self.height)),
                         .show(.screening("colorectal")), .show(.supplement(Self.creatine)), .show(.sheet(.addSupplement)),
                         .show(.medicine(Self.statin)), .show(.questionCard(Self.card)), .show(.addingTest(nil)), .refused("New"), .picked(Self.iron)]
        for run in 0..<2000 {
            var state = P()
            var dismissals: [E] = []
            var trail: [String] = []
            for _ in 0..<24 {
                let event: E
                if !dismissals.isEmpty, rng.next() % 3 == 0 {
                    event = dismissals.removeFirst()
                } else if let shown = state.up.shown, rng.next() % 3 == 0 {
                    event = .closed(shown)
                } else {
                    event = asks[Int(rng.next() % UInt64(asks.count))]
                }
                state = MyDataView.transition(state, event)
                trail.append("\(event)")
                if case .closed(let shown) = event, shown != .refusal {
                    if shown != .addingTest { dismissals.append(.gone) }
                    else if case .handingOff = state.up { dismissals.append(.handedOff(Self.height)) }
                    else { dismissals.append(.handedOff(nil)) }
                }
                if case .none = state.up, dismissals.isEmpty {
                    XCTAssertNil(state.held, "run \(run): \(trail.joined(separator: " > "))")
                }
            }
        }
    }

    func testASupplementSheetWithNothingToDrawClosesAndFreesThePage_US73_AC17() {
        for (up, shown) in [(U.supplement(Self.creatine), MyDataView.Shown.supplement), (.sheet(.addSupplement), .sheet(.addSupplement))] {
            var state = MyDataView.transition(P(up: up), .closed(shown))
            XCTAssertEqual(name(state), "none", name(up))
            state = MyDataView.transition(state, .gone)
            state = MyDataView.transition(state, .show(.medicine(Self.statin)))
            XCTAssertEqual(name(state), "medicine.statin", "\(name(up)): the next row's sheet opens")
        }
    }

    func testSheetUpIsTheTourCover_US73_AC16() {
        for up in Self.ups {
            let drawn: Bool = if case .none = up { false } else if case .handingOff = up { false } else { true }
            XCTAssertEqual(P(up: up).sheetUp, drawn, name(up))
            XCTAssertEqual(P(up: up).idle, name(up) == "none", "\(name(up)): the Inbox question waits (US-82 AC10)")
            XCTAssertFalse(P(up: up, held: "Held").idle)
            XCTAssertTrue(P(up: up, held: "Held").sheetUp, "\(name(up)) with a refusal held")
        }
    }
}

private struct SplitMix {
    var seed: UInt64
    mutating func next() -> UInt64 {
        seed &+= 0x9E37_79B9_7F4A_7C15
        var z = seed
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_89BE_2331_11EB
        return z ^ (z >> 31)
    }
}
