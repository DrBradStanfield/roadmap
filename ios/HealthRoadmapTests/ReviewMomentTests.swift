import XCTest
@testable import HealthRoadmap

/// US-25 AC10 (and the AC below it): the rating request asks only while a plan card is on screen on My health.
/// Plan cards are counted as they come and go, so one leaving while another stays keeps the moment, and the
/// once-a-session analytics event plays no part.
final class ReviewMomentTests: XCTestCase {
    func testTransitionTable() {
        let rows: [(ReviewMoment, ReviewMoment.Event, ReviewMoment)] = [
            (.noPlan, .cardAppeared, .planOnScreen(cards: 1)),
            (.noPlan, .cardDisappeared, .noPlan),
            (.planOnScreen(cards: 1), .cardAppeared, .planOnScreen(cards: 2)),
            (.planOnScreen(cards: 2), .cardDisappeared, .planOnScreen(cards: 1)),
            (.planOnScreen(cards: 1), .cardDisappeared, .noPlan),
        ]
        for (state, event, next) in rows {
            XCTAssertEqual(ReviewMoment.transition(state, event), next, "\(state) + \(event)")
        }
    }

    func testAsksOnlyWithAPlanCardOnScreenOnMyHealth() {
        XCTAssertTrue(ReviewMoment.planOnScreen(cards: 1).asks(on: .health))
        XCTAssertFalse(ReviewMoment.planOnScreen(cards: 1).asks(on: .chat))
        XCTAssertFalse(ReviewMoment.noPlan.asks(on: .health))
        XCTAssertFalse(ReviewMoment.noPlan.asks(on: .chat))
    }

    /// A card seen, then gone (another page of My health, or scrolled away): the pause that ends then does not ask.
    func testACardSeenAndGoneDoesNotAsk() {
        let seen = ReviewMoment.transition(.noPlan, .cardAppeared)
        XCTAssertTrue(seen.asks(on: .health))
        XCTAssertFalse(ReviewMoment.transition(seen, .cardDisappeared).asks(on: .health))
    }
}
