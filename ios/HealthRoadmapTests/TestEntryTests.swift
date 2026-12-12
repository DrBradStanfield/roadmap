import XCTest
@testable import HealthRoadmap

/// US-77 AC10: what the shared table (ScreeningTestSheetTableTests.swift, US-77 AC26) does not say. Every step,
/// event, start and edit of `TestEntry` is a row of that table; here only the test Save sends and the result step's
/// heading from an older engine.
final class TestEntryTests: XCTestCase {
    func testSaveSendsTheWholeTestOnce_US77_AC10() {
        var entry = TestEntry.start(methods: ["fit_annual", "colonoscopy_10yr"], month: "2026-11")
        for event: TestEntry.Event in [.method("fit_annual"), .month("2025-09"), .monthDone, .result("normal")] {
            entry = TestEntry.transition(entry, event)
        }
        XCTAssertEqual(entry.test, ScreeningTest(method: "fit_annual", date: "2025-09", result: "normal"))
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
