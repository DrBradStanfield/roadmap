import XCTest
@testable import HealthRoadmap

/// US-25 AC56: a form question's row holds one state (`FormFieldAsk`): asking in a sheet, a menu
/// answer landing, or its refusal, changed only by `transition`. The table names every state and
/// event and the state that follows.
final class FormFieldAskTests: XCTestCase {
    private let words = "That answer is not offered."

    func testEveryStateAndEvent_US25_AC56() {
        let states: [FormFieldAsk] = [.idle, .asking(.month), .asking(.number), .answering, .refused(words)]
        let events: [FormFieldAsk.Event] = [.ask(.month), .ask(.number), .closed, .pick, .answered(refusal: nil), .answered(refusal: words), .dismissed]
        // One row per state, one column per event above.
        let table: [[FormFieldAsk]] = [
            [.asking(.month), .asking(.number), .idle, .answering, .idle, .idle, .idle],
            [.asking(.month), .asking(.month), .idle, .asking(.month), .asking(.month), .asking(.month), .asking(.month)],
            [.asking(.number), .asking(.number), .idle, .asking(.number), .asking(.number), .asking(.number), .asking(.number)],
            [.answering, .answering, .answering, .answering, .idle, .refused(words), .answering],
            [.refused(words), .refused(words), .refused(words), .refused(words), .refused(words), .refused(words), .idle],
        ]
        for (state, row) in zip(states, table) {
            for (event, next) in zip(events, row) {
                XCTAssertEqual(FormFieldAsk.transition(state, event), next, "\(state) + \(event)")
            }
        }
    }

    /// What the row draws from the state: the sheet only while asking, the alert only on a refusal.
    func testTheSheetAndTheAlertComeFromTheState_US25_AC56() {
        XCTAssertEqual([FormFieldAsk.idle, .asking(.month), .asking(.number), .answering, .refused(words)].map(\.sheet), [nil, .month, .number, nil, nil])
        XCTAssertEqual([FormFieldAsk.idle, .asking(.month), .answering, .refused(words)].map(\.refusal), [nil, nil, nil, words])
    }

    /// A quick change back while an answer lands is never lost: the menu waits, and a second pick
    /// is not taken until the first has landed.
    func testASecondPickWaitsForTheFirst_US25_AC56() {
        var mode = FormFieldAsk.transition(.idle, .pick)
        mode = FormFieldAsk.transition(mode, .pick)
        XCTAssertEqual(mode, .answering)
        XCTAssertEqual(FormFieldAsk.transition(mode, .answered(refusal: nil)), .idle)
    }
}
