import XCTest
@testable import HealthRoadmap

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

    func testTheSheetAndTheAlertComeFromTheState_US25_AC56() {
        XCTAssertEqual([FormFieldAsk.idle, .asking(.month), .asking(.number), .answering, .refused(words)].map(\.sheet), [nil, .month, .number, nil, nil])
        XCTAssertEqual([FormFieldAsk.idle, .asking(.month), .answering, .refused(words)].map(\.refusal), [nil, nil, nil, words])
    }

    /// The menu must wait until the first answer lands so a quick change back is never lost.
    func testASecondPickWaitsForTheFirst_US25_AC56() {
        var mode = FormFieldAsk.transition(.idle, .pick)
        mode = FormFieldAsk.transition(mode, .pick)
        XCTAssertEqual(mode, .answering)
        XCTAssertEqual(FormFieldAsk.transition(mode, .answered(refusal: nil)), .idle)
    }
}
