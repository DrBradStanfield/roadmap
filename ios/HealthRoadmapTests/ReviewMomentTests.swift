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

    /// Scrolling My health sends these events for each plan card, so a redraw of the page at each made it lag.
    @MainActor
    func testCardsScrolledPastAskWithoutRedrawingThePage_US25_AC77() async throws {
        let (cards, seen) = (PlanCardsOnScreen(), Seen())
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.rootViewController = UIHostingController(rootView: Page(cards: cards, seen: seen))
        window.isHidden = false
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(seen.asks, 0, "no plan card yet")
        let drawn = seen.draws
        XCTAssertGreaterThan(drawn, 0, "the page is up")

        for asks in 1...3 {
            cards.send(.cardAppeared("a"))
            cards.send(.cardAppeared("b"))
            for _ in 0..<100 where seen.asks < asks { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(seen.asks, asks, "a plan card on screen asks once")
            cards.send(.cardDisappeared("a"))
            cards.send(.cardDisappeared("b"))
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertEqual(seen.draws, drawn, "no card redrew the page")
    }

    private final class Seen { var draws = 0, asks = 0 }

    /// RootView's shape: it holds the cards on screen, and the ask hangs on it.
    private struct Page: View {
        @State var cards: PlanCardsOnScreen
        let seen: Seen

        var body: some View {
            let _ = seen.draws += 1
            Text("My health").modifier(ReviewAsk(cards: cards, tab: .health, scene: .active, pause: .zero) { seen.asks += 1 })
        }
    }
}
