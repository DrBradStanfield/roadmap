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
