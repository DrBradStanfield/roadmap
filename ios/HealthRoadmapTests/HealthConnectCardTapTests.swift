import XCTest
@testable import HealthRoadmap

/// The Apple Health card's button is one state (US-56 AC5b, AC5c): idle, or running the
/// connect or Settings it began under. A second tap while it runs starts nothing.
final class HealthConnectCardTapTests: XCTestCase {
    func testTheTapTable_US56_AC5b() {
        typealias Card = HealthConnectCard
        let rows: [(Card.Tap, Card.TapEvent, Card.Tap, String)] = [
            (.idle, .tapped(.ask), .running(.ask), "Continue runs the connect"),
            (.idle, .tapped(.settings), .running(.settings), "Open Settings runs its check"),
            (.running(.ask), .tapped(.ask), .running(.ask), "a second tap starts nothing"),
            (.running(.ask), .tapped(.settings), .running(.ask), "keeps the work it began under"),
            (.running(.settings), .finished, .idle, "its end frees the button"),
            (.running(.ask), .finished, .idle, "its end frees the button"),
            (.idle, .finished, .idle, "nothing running"),
        ]
        for (tap, event, expected, why) in rows {
            XCTAssertEqual(Card.transition(tap, event), expected, why)
        }
    }
}
