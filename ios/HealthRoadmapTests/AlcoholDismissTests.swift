import XCTest
@testable import HealthRoadmap

/// The reduce-alcohol card's Dismiss is one state, changed by one pure transition
/// (US-60 AC3, AC7): ask, answer, "I still drink" tells once, cancel.
final class AlcoholDismissTests: XCTestCase {
    private typealias Flow = AlcoholDismissFlow
    private let line = "The card stays while you drink."
    private let noSave: (MyData.Alcohol) -> Void = { _ in }

    /// The state's name, since a state that holds a save is not Equatable.
    private func name(_ state: Flow) -> String {
        switch state {
        case .idle: "idle"
        case .asking: "asking"
        case .telling(let words): "telling \(words)"
        }
    }

    func testTheDismissTable_US60_AC3() {
        let asking = Flow.asking(save: noSave)
        let telling = Flow.telling(line)
        let rows: [(Flow, Flow.Event, String, MyData.Alcohol?, String)] = [
            (.idle, .tap(save: noSave), "asking", nil, "Dismiss asks"),
            (asking, .tap(save: noSave), "asking", nil, "a second tap keeps the open question"),
            (telling, .tap(save: noSave), "telling \(line)", nil, "a tap under the alert changes nothing"),
            (asking, .choose(.save(.noDrinking), stillDrinks: line), "idle", .noDrinking, "an answer saves, once"),
            (asking, .choose(.save(.drinks), stillDrinks: line), "idle", .drinks, "any answer saves"),
            (asking, .choose(.explain, stillDrinks: line), "telling \(line)", nil, "\"I still drink\" saves nothing and tells"),
            (asking, .dialogClosed, "idle", nil, "cancel closes, saving nothing"),
            (telling, .dialogClosed, "telling \(line)", nil, "the dialog closing keeps the line for its alert"),
            (.idle, .choose(.explain, stillDrinks: line), "telling \(line)", nil, "a choice after the close still tells"),
            (.idle, .choose(.save(.noDrinking), stillDrinks: line), "idle", .noDrinking, "a choice after the close still saves"),
            (telling, .alertClosed, "idle", nil, "the line shows once"),
            (.idle, .alertClosed, "idle", nil, "no alert, nothing"),
            (asking, .alertClosed, "asking", nil, "no alert while asking"),
            (.idle, .dialogClosed, "idle", nil, "no dialog, nothing"),
        ]
        for (state, event, expected, saves, why) in rows {
            let next = Flow.transition(state, event)
            XCTAssertEqual(name(next.state), expected, why)
            XCTAssertEqual(next.saves, saves, why)
        }
    }

    /// The dialog's arrow and the alert read the state: only asking holds a save, only telling a line.
    func testTheDialogAndAlertReadTheState_US60_AC3() {
        XCTAssertNotNil(Flow.asking(save: noSave).asking)
        XCTAssertNil(Flow.asking(save: noSave).telling)
        XCTAssertEqual(Flow.telling(line).telling, line)
        XCTAssertNil(Flow.telling(line).asking)
        XCTAssertNil(Flow.idle.asking)
        XCTAssertNil(Flow.idle.telling)
    }
}
