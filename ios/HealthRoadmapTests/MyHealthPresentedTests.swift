import XCTest
@testable import HealthRoadmap

/// US-73 AC16: My health's one named state for what it has up. Each row names the state, the event and the
/// state that follows, plus what the tour's cover (`sheetUp`) reads there.
final class MyHealthPresentedTests: XCTestCase {
    typealias P = MyDataView.Presented
    typealias E = MyDataView.Event

    private let screen = RecordStore.Screen(erase: nil, epoch: nil, erasures: 0, units: "si", choices: "", lpaUnit: "mg/dL")
    private var pick: MyDataView.PickedTest { .init(pick: .named("Ferritin", units: ["ug/L"]), seen: screen) }
    private var entry: MyDataView.Entry { .height(screen) }

    /// A state as a word, so rows compare without Equatable on the engine's row types.
    private func name(_ state: P) -> String {
        switch state {
        case .none: "none"
        case .sheet(let plain): "sheet.\(plain)"
        case .entry(let entry): "entry.\(entry.id)"
        case .addingTest(let pick): pick == nil ? "addingTest" : "addingTest.picked"
        case .handingOff: "handingOff"
        case .refusal(let words): "refusal.\(words)"
        case .picking: "picking"
        }
    }

    private func check(_ rows: [(P, E, String)], file: StaticString = #filePath, line: UInt = #line) {
        for (i, (state, event, want)) in rows.enumerated() {
            XCTAssertEqual(name(MyDataView.transition(state, event)), want, "row \(i): \(name(state)) x \(event)", file: file, line: line)
        }
    }

    /// Every call site's event from nothing up: the title row's Settings and Sync, "Add your details", "Upload
    /// labs" and the tour's tip 3, "Add blood test", the height row, a refused alcohol answer, a picker's edit.
    func testEachCallSiteOpensItsSheetFromNone_US73_AC16() {
        check([
            (.none, .show(.sheet(.settings)), "sheet.settings"),
            (.none, .show(.sheet(.sync)), "sheet.sync"),
            (.none, .show(.sheet(.labs)), "sheet.labs"),
            (.none, .show(.addingTest(nil)), "addingTest"),
            (.none, .show(.entry(entry)), "entry.height"),
            (.none, .show(.refusal("No")), "refusal.No"),
            (.none, .pickStarted, "picking"),
        ])
    }

    /// A second request while anything is up is dropped: the sheet up stays, so one shows at a time.
    func testASecondRequestWhileOneIsUpIsDropped_US73_AC16() {
        let up: [P] = [.sheet(.sync), .sheet(.settings), .sheet(.labs), .entry(entry), .addingTest(nil), .addingTest(pick),
                       .handingOff(pick), .refusal("No"), .picking]
        let asks: [E] = [.show(.sheet(.settings)), .show(.sheet(.labs)), .show(.entry(entry)), .show(.addingTest(nil)),
                         .show(.refusal("Other")), .pickStarted]
        check(up.flatMap { state in asks.map { (state, $0, name(state)) } })
    }

    /// A close clears only the sheet it names; a stale close from another binding leaves the state.
    func testACloseClearsOnlyWhatItNames_US73_AC16() {
        check([
            (.sheet(.sync), .closed(.sheet(.sync)), "none"),
            (.sheet(.settings), .closed(.sheet(.settings)), "none"),
            (.sheet(.labs), .closed(.sheet(.labs)), "none"),
            (.entry(entry), .closed(.entry), "none"),
            (.refusal("No"), .closed(.refusal), "none"),
            (.addingTest(nil), .closed(.addingTest), "none"),
            (.sheet(.sync), .closed(.sheet(.labs)), "sheet.sync"),
            (.entry(entry), .closed(.sheet(.sync)), "entry.height"),
            (.sheet(.labs), .closed(.entry), "sheet.labs"),
            (.none, .closed(.entry), "none"),
            (.picking, .closed(.refusal), "picking"),
            (.handingOff(pick), .closed(.addingTest), "handingOff"),
        ])
    }

    /// Add blood test keeps its pick until it has gone; its close hands the pick on, and the entry opens, or
    /// nothing when the test is no longer there.
    func testAPickOpensItsEntryAfterAddBloodTestHasGone_US73_AC16() {
        check([
            (.addingTest(nil), .picked(pick), "addingTest.picked"),
            (.none, .picked(pick), "none"),
            (.sheet(.sync), .picked(pick), "sheet.sync"),
            (.addingTest(pick), .closed(.addingTest), "handingOff"),
            (.handingOff(pick), .handedOff(entry), "entry.height"),
            (.handingOff(pick), .handedOff(nil), "none"),
            (.none, .handedOff(nil), "none"),
            (.none, .handedOff(entry), "none"),
        ])
    }

    /// A picker's edit: refused words raise the alert, a save clears it; a landing with nothing in flight is ignored.
    func testAPickersEditLandsAsTheAlertOrNothing_US73_AC16() {
        check([
            (.picking, .pickLanded(refusal: "No"), "refusal.No"),
            (.picking, .pickLanded(refusal: nil), "none"),
            (.none, .pickLanded(refusal: "No"), "none"),
            (.sheet(.sync), .pickLanded(refusal: nil), "sheet.sync"),
        ])
    }

    /// What the tour's cover reads: up while a sheet or the alert is; not while a pick is on its way or a
    /// picker's edit lands, as the separate fields read before.
    func testSheetUpIsTheTourCover_US73_AC16() {
        let up: [P] = [.sheet(.sync), .sheet(.settings), .sheet(.labs), .entry(entry), .addingTest(nil), .addingTest(pick), .refusal("No")]
        for state in up { XCTAssertTrue(state.sheetUp, name(state)) }
        for state in [P.none, .handingOff(pick), .picking] { XCTAssertFalse(state.sheetUp, name(state)) }
        XCTAssertTrue(P.picking.isPicking)
        XCTAssertFalse(P.refusal("No").isPicking)
    }
}
