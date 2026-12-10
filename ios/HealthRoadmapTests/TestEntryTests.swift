import XCTest
@testable import HealthRoadmap

/// US-77 AC10: the add and edit sheet's one named state. A new test is held in the sheet and written once, on
/// Save: no step before Save asks the store for anything, so a cancel leaves the record as it was. An edit starts
/// at the result with every answer filled in; the sheet offers no "Not yet started" (Remove this test retracts).
final class TestEntryTests: XCTestCase {
    private let start = TestEntry.start(methods: ["fit_annual", "colonoscopy_10yr"], month: "2026-11")

    func testTheAddFlowHoldsEveryAnswerUntilSave_US77_AC10() {
        var entry = start
        XCTAssertEqual(entry.step, .method)
        entry = TestEntry.transition(entry, .monthDone)
        XCTAssertEqual(entry.step, .method, "no month step before a method")
        entry = TestEntry.transition(entry, .method("fit_annual"))
        XCTAssertEqual(entry.step, .month)
        entry = TestEntry.transition(entry, .month("2025-09"))
        entry = TestEntry.transition(entry, .monthDone)
        XCTAssertEqual(entry.step, .result, "straight to the result: nothing is written to open it")
        XCTAssertFalse(entry.canSave, "a result is needed")
        entry = TestEntry.transition(entry, .result("normal"))
        XCTAssertTrue(entry.canSave)
        XCTAssertFalse(entry.busy, "nothing in flight before Save")
        XCTAssertEqual(entry.test, ScreeningTest(method: "fit_annual", date: "2025-09", result: "normal"))
        entry = TestEntry.transition(entry, .save)
        XCTAssertEqual(entry.step, .saving)
        XCTAssertEqual(TestEntry.transition(entry, .result("abnormal")), entry, "busy: answers wait")
        XCTAssertEqual(TestEntry.transition(entry, .landed(.saved())).step, .done)
        let refused = TestEntry.transition(entry, .landed(.refused(message: "No.", existingId: nil)))
        XCTAssertEqual(refused.step, .result)
        XCTAssertEqual(refused.message, "No.")
    }

    func testAOneMethodScreeningStartsAtTheMonth_US77_AC10() {
        let lung = TestEntry.start(methods: ["annual_ldct"], month: "2026-11")
        XCTAssertEqual(lung.step, .month)
        XCTAssertEqual(lung.draft.method, "annual_ldct")
    }

    func testAChangedMethodAsksTheMonthAndResultAgain_US77_AC10() {
        var entry = TestEntry.editing(ScreeningTest(method: "fit_annual", date: "2025-09", result: "normal"))
        XCTAssertEqual(entry.step, .result)
        XCTAssertTrue(entry.canSave)
        entry = TestEntry.transition(entry, .method("colonoscopy_10yr"))
        XCTAssertEqual(entry.step, .month)
        XCTAssertEqual(entry.draft.result, "")
        XCTAssertFalse(entry.canSave)
    }

    /// US-77 AC10a: one action at a time on a test. Remove is a step of the same state, so while the retract is in
    /// flight Save, Remove and every answer wait, and the sheet is busy (no Back, no swipe-down). A refusal returns
    /// to the step Remove was pressed from, with the engine's words. Each row starts from a literal state, so a row
    /// cannot pass because `transition` handed back its input.
    func testRemoveIsAStepOfTheEntry_US77_AC10a() {
        let full = TestDraft(method: "fit_annual", month: "2025-09", result: "normal")
        let noResult = TestDraft(method: "colonoscopy_10yr", month: "2025-09", result: "")
        let empty = TestDraft(method: "", month: "2025-09", result: "")
        func at(_ step: TestEntry.Step, _ draft: TestDraft = full, _ message: String? = nil) -> TestEntry {
            TestEntry(step: step, draft: draft, message: message)
        }
        let no = RecordStore.ApplyResult.refused(message: "No.", existingId: nil)
        let rows: [(String, TestEntry, TestEntry.Event, TestEntry)] = [
            ("result + remove", at(.result), .remove, at(.removing(from: .result))),
            ("old words + remove clears them", at(.result, full, "Old."), .remove, at(.removing(from: .result))),
            ("old words + save clears them", at(.result, full, "Old."), .save, at(.saving)),
            ("month + remove", at(.month, noResult), .remove, at(.removing(from: .month), noResult)),
            ("removing + save waits", at(.removing(from: .result)), .save, at(.removing(from: .result))),
            ("removing + remove waits", at(.removing(from: .result)), .remove, at(.removing(from: .result))),
            ("removing + result waits", at(.removing(from: .result)), .result("abnormal"), at(.removing(from: .result))),
            ("removing + method waits", at(.removing(from: .result)), .method("colonoscopy_10yr"), at(.removing(from: .result))),
            ("removing + month waits", at(.removing(from: .result)), .month("2025-10"), at(.removing(from: .result))),
            ("removing + monthDone waits", at(.removing(from: .month), noResult), .monthDone, at(.removing(from: .month), noResult)),
            ("removing + landed is ignored", at(.removing(from: .result)), .landed(no), at(.removing(from: .result))),
            ("removing + removed(refused)", at(.removing(from: .result)), .removed(no), at(.result, full, "No.")),
            ("removing from month + removed(refused)", at(.removing(from: .month), noResult), .removed(no), at(.month, noResult, "No.")),
            ("removing from method + removed(refused)", at(.removing(from: .method), empty), .removed(no), at(.method, empty, "No.")),
            ("removing + removed(saved)", at(.removing(from: .result)), .removed(.saved()), at(.done)),
            ("saving + remove waits", at(.saving), .remove, at(.saving)),
            ("saving + removed is ignored", at(.saving), .removed(.saved()), at(.saving)),
            ("method + removed is ignored", at(.method, empty), .removed(.saved()), at(.method, empty)),
            ("month + removed is ignored", at(.month, noResult), .removed(no), at(.month, noResult)),
            ("result + removed is ignored", at(.result), .removed(.saved()), at(.result)),
            ("done + removed stays done", at(.done), .removed(no), at(.done)),
        ]
        for (name, from, event, expected) in rows {
            XCTAssertEqual(TestEntry.transition(from, event), expected, name)
        }
        let refusedAtMethod = TestEntry.transition(at(.removing(from: .method), empty), .removed(no))
        XCTAssertFalse(refusedAtMethod.canSave, "a refusal never opens Save without a method")
        XCTAssertEqual(TestEntry.transition(refusedAtMethod, .save), refusedAtMethod, "Save does nothing there")
        XCTAssertTrue(at(.removing(from: .result)).busy, "Back, swipe-down and Remove are held while the retract runs")
        XCTAssertFalse(at(.removing(from: .result)).canSave)
        XCTAssertEqual(at(.removing(from: .month)).shown, .month, "the screen stays on the step it began from")
        XCTAssertEqual(at(.saving).shown, .result)
    }

    /// The result step's heading: the form's question once it asks, else the engine's words for it, never empty.
    func testTheResultStepHasAHeadingBeforeTheFormAsks_US77_AC10() {
        let method = FormField.choice(key: "colorectal_method", label: "Screening method", hint: nil, options: [], value: "")
        let before = ScreeningRecord(group: FormGroup(id: "colorectal", title: "Colorectal", notes: [], fields: [method]))
        XCTAssertNil(before.resultField)
        XCTAssertEqual(before.resultQuestion(["colorectal": "Result"]), "Result")
        XCTAssertEqual(before.resultQuestion(nil), "", "an older engine sends none")
        let result = FormField.choice(key: "colorectal_result", label: "Result of the test", hint: nil, options: [], value: "")
        let after = ScreeningRecord(group: FormGroup(id: "colorectal", title: "Colorectal", notes: [], fields: [method, result]))
        XCTAssertEqual(after.resultQuestion(["colorectal": "Result"]), "Result of the test")
    }
}
