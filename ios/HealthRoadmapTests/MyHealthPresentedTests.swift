import XCTest
@testable import HealthRoadmap

/// US-73 AC16: My health's one named state for what it has up. The grid runs every state against every event;
/// each changed cell is written out by hand, and every other cell must leave the state unchanged.
final class MyHealthPresentedTests: XCTestCase {
    typealias P = MyDataView.Presented
    typealias U = MyDataView.Up
    typealias E = MyDataView.Event

    private static let screen = RecordStore.Screen(erase: nil, epoch: nil, erasures: 0, units: "si", choices: "", lpaUnit: "mg/dL")
    private static let ferritin = MyDataView.PickedTest(pick: .named("Ferritin", units: ["ug/L"]), seen: screen)
    private static let iron = MyDataView.PickedTest(pick: .named("Iron", units: ["umol/L"]), seen: screen)
    private static let height = MyDataView.Entry.height(screen)

    /// A state as a word, so cells compare without Equatable on the engine's row types.
    private func name(_ state: P) -> String {
        name(state.up) + (state.held.map { "+held:\($0)" } ?? "")
    }

    private func name(_ up: U) -> String {
        switch up {
        case .none: "none"
        case .sheet(let plain): "\(plain)"
        case .entry(let entry): "entry.\(entry.id)"
        case .addingTest(let pick): "addingTest" + (pick.map { ".\(test($0))" } ?? "")
        case .handingOff(let pick): "handingOff.\(test(pick))"
        case .refusal(let words): "refusal:\(words)"
        }
    }

    private func test(_ pick: MyDataView.PickedTest) -> String {
        if case .named(let name, _) = pick.pick { name } else { "row" }
    }

    private static let ups: [U] = [.none, .sheet(.sync), .sheet(.settings), .sheet(.labs), .entry(height),
                                   .addingTest(nil), .addingTest(ferritin), .handingOff(ferritin), .refusal("Up")]
    /// Every state: each `Up` alone and with a held refusal.
    private static let states: [P] = ups.flatMap { [P(up: $0), P(up: $0, held: "Held")] }
    private static let events: [(String, E)] = [
        ("show.sync", .show(.sheet(.sync))), ("show.settings", .show(.sheet(.settings))), ("show.labs", .show(.sheet(.labs))),
        ("show.entry", .show(.entry(height))), ("show.addingTest", .show(.addingTest(nil))),
        ("refused", .refused("New")), ("picked.Iron", .picked(iron)),
        ("closed.sync", .closed(.sheet(.sync))), ("closed.settings", .closed(.sheet(.settings))), ("closed.labs", .closed(.sheet(.labs))),
        ("closed.entry", .closed(.entry)), ("closed.addingTest", .closed(.addingTest)), ("closed.refusal", .closed(.refusal)),
        ("gone", .gone), ("handedOff.entry", .handedOff(height)), ("handedOff.nil", .handedOff(nil)),
    ]

    /// The cells that change the state, "state x event": what follows. Every other cell leaves it unchanged.
    private static let changes: [String: String] = [
        // Nothing up: a sheet opens; a refusal shows at once.
        "none x show.sync": "sync", "none x show.settings": "settings", "none x show.labs": "labs",
        "none x show.entry": "entry.height", "none x show.addingTest": "addingTest", "none x refused": "refusal:New",
        // A sheet has closed and its close has not run: another sheet may open, with the refusal still held; a newer
        // refusal shows at once and replaces it; the close shows the held one.
        "none+held:Held x show.sync": "sync+held:Held", "none+held:Held x show.settings": "settings+held:Held",
        "none+held:Held x show.labs": "labs+held:Held", "none+held:Held x show.entry": "entry.height+held:Held",
        "none+held:Held x show.addingTest": "addingTest+held:Held", "none+held:Held x refused": "refusal:New",
        "none+held:Held x gone": "refusal:Held",
        // A sheet up: a refusal is held (a later one replaces it); its own close clears it, keeping the held refusal.
        "sync x refused": "sync+held:New", "sync x closed.sync": "none",
        "sync+held:Held x refused": "sync+held:New", "sync+held:Held x closed.sync": "none+held:Held",
        "settings x refused": "settings+held:New", "settings x closed.settings": "none",
        "settings+held:Held x refused": "settings+held:New", "settings+held:Held x closed.settings": "none+held:Held",
        "labs x refused": "labs+held:New", "labs x closed.labs": "none",
        "labs+held:Held x refused": "labs+held:New", "labs+held:Held x closed.labs": "none+held:Held",
        "entry.height x refused": "entry.height+held:New", "entry.height x closed.entry": "none",
        "entry.height+held:Held x refused": "entry.height+held:New", "entry.height+held:Held x closed.entry": "none+held:Held",
        // Add blood test: a pick is kept, a second replaces it; its close hands a pick on, or clears.
        "addingTest x refused": "addingTest+held:New", "addingTest x picked.Iron": "addingTest.Iron",
        "addingTest x closed.addingTest": "none",
        "addingTest+held:Held x refused": "addingTest+held:New", "addingTest+held:Held x picked.Iron": "addingTest.Iron+held:Held",
        "addingTest+held:Held x closed.addingTest": "none+held:Held",
        "addingTest.Ferritin x refused": "addingTest.Ferritin+held:New", "addingTest.Ferritin x picked.Iron": "addingTest.Iron",
        "addingTest.Ferritin x closed.addingTest": "handingOff.Ferritin",
        "addingTest.Ferritin+held:Held x refused": "addingTest.Ferritin+held:New",
        "addingTest.Ferritin+held:Held x picked.Iron": "addingTest.Iron+held:Held",
        "addingTest.Ferritin+held:Held x closed.addingTest": "handingOff.Ferritin+held:Held",
        // The pick on its way: its entry opens (a held refusal waits behind it), or nothing does and the refusal shows.
        "handingOff.Ferritin x refused": "handingOff.Ferritin+held:New",
        "handingOff.Ferritin x handedOff.entry": "entry.height", "handingOff.Ferritin x handedOff.nil": "none",
        "handingOff.Ferritin+held:Held x refused": "handingOff.Ferritin+held:New",
        "handingOff.Ferritin+held:Held x handedOff.entry": "entry.height+held:Held",
        "handingOff.Ferritin+held:Held x handedOff.nil": "refusal:Held",
        // The alert up: a newer refusal replaces its words; its close clears it.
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

    /// Review R1: a picker's save in flight is not a presentation. From what My health holds while a pick saves
    /// (nothing up), the Height row's entry opens. Before, `picking` was a case of the union and dropped it.
    func testHeightOpensWhileAPickSaves_US73_AC16() {
        XCTAssertEqual(name(MyDataView.transition(P(), .show(.entry(Self.height)))), "entry.height")
        XCTAssertTrue(MyDataView.transition(P(), .show(.entry(Self.height))).sheetUp)
    }

    /// Review R2: a refusal that comes while a sheet is up shows, in the engine's words, once that sheet has gone;
    /// a later one replaces it.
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

    /// What the tour's cover reads, as main's fields read it: up while a sheet or the alert is, or a refusal
    /// waits; not while only a pick is on its way to its entry sheet.
    func testSheetUpIsTheTourCover_US73_AC16() {
        for up in Self.ups {
            let drawn: Bool = if case .none = up { false } else if case .handingOff = up { false } else { true }
            XCTAssertEqual(P(up: up).sheetUp, drawn, name(up))
            XCTAssertTrue(P(up: up, held: "Held").sheetUp, "\(name(up)) with a refusal held")
        }
    }
}
