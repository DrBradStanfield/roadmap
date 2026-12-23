import SwiftUI
import XCTest
@testable import HealthRoadmap

/// Track visible cards by anchor, independently of the once-a-session analytics event.
final class ReviewMomentTests: XCTestCase {
    func testTransitionTable() {
        let rows: [(ReviewMoment, ReviewMoment.Event, ReviewMoment)] = [
            (.noPlan, .cardAppeared("a"), .planOnScreen(cards: ["a"])),
            (.noPlan, .cardDisappeared("a"), .noPlan),
            (.planOnScreen(cards: ["a"]), .cardAppeared("b"), .planOnScreen(cards: ["a", "b"])),
            (.planOnScreen(cards: ["a"]), .cardAppeared("a"), .planOnScreen(cards: ["a"])),
            (.planOnScreen(cards: ["a", "b"]), .cardDisappeared("a"), .planOnScreen(cards: ["b"])),
            (.planOnScreen(cards: ["a"]), .cardDisappeared("b"), .planOnScreen(cards: ["a"])),
            (.planOnScreen(cards: ["a"]), .cardDisappeared("a"), .noPlan),
        ]
        for (state, event, next) in rows {
            XCTAssertEqual(ReviewMoment.transition(state, event), next, "\(state) + \(event)")
        }
    }

    func testAsksOnlyWithAPlanCardOnScreenOnMyHealthWhileActive() {
        let shown = ReviewMoment.planOnScreen(cards: ["a"])
        let rows: [(ReviewMoment, RootView.Tab, ScenePhase, Bool)] = [
            (shown, .health, .active, true),
            (shown, .health, .inactive, false),
            (shown, .health, .background, false),
            (shown, .chat, .active, false),
            (.noPlan, .health, .active, false),
            (.noPlan, .chat, .background, false),
        ]
        for (moment, tab, scene, asks) in rows {
            XCTAssertEqual(moment.asks(on: tab, scene: scene), asks, "\(moment) on \(tab), \(scene)")
        }
    }

    func testACardSeenAndGoneDoesNotAsk() {
        let seen = ReviewMoment.transition(ReviewMoment.transition(.noPlan, .cardAppeared("a")), .cardAppeared("a"))
        XCTAssertTrue(seen.asks(on: .health, scene: .active))
        XCTAssertFalse(ReviewMoment.transition(seen, .cardDisappeared("a")).asks(on: .health, scene: .active))
    }
}
