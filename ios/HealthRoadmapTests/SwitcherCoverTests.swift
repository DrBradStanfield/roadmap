import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC88: a plain cover over the app in the app switcher.
@MainActor
final class SwitcherCoverTests: XCTestCase {
    private typealias State = SwitcherCoverState
    private let front = State.front(expectsPrompt: false), asked = State.front(expectsPrompt: true)

    private func scene() throws -> UIWindowScene {
        try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
    }

    func testTheCoversTable_US25_AC88() {
        // promptAsked, promptEnded, inactive, background, active
        let table: [(State, [State])] = [
            (front, [asked, front, .covered, .covered, front]),
            (asked, [asked, front, .behindPrompt, .covered, front]),
            (.behindPrompt, [.behindPrompt, .behindPrompt, .behindPrompt, .covered, front]),
            (.covered, [.covered, .covered, .covered, .covered, front]),
        ]
        for (state, nexts) in table {
            for (event, next) in zip(State.Event.allCases, nexts) { XCTAssertEqual(State.transition(state, event), next, "\(state) x \(event)") }
        }
    }

    /// Posted to a centre of its own, so the app's cover stays out of it.
    func testTheCoverGoesUpBeforeThePictureAndComesDownInFront_US25_AC88() throws {
        let cover = SwitcherCover(), center = NotificationCenter(), scene = try scene()
        cover.start(center: center)
        for leaving in [UIScene.willDeactivateNotification, UIScene.didEnterBackgroundNotification] {
            center.post(name: leaving, object: scene)
            let window = try XCTUnwrap(cover.window, "up as the notification returns: \(leaving.rawValue)")
            XCTAssertFalse(window.isHidden)
            XCTAssertEqual(window.frame, scene.screen.bounds)
            XCTAssertGreaterThan(window.windowLevel, .alert, "over sheets and alerts")
            XCTAssertEqual(window.backgroundColor?.cgColor.alpha, 1)
            center.post(name: UIScene.didActivateNotification, object: scene)
            XCTAssertNil(cover.window)
            XCTAssertFalse(scene.windows.contains(window), "nothing left over the app")
        }
    }

    func testTheTextAndTheCursorStay_US25_AC88() async throws {
        let heard = try await Heard(Color.clear), cover = SwitcherCover(), scene = try scene()
        defer { heard.stop() }
        try await heard.open(TextBox(), focused: false)
        try await heard.type("70", in: 0)
        let key = scene.keyWindow
        for event in [State.Event.inactive, .background, .active] {
            cover.send(event, in: scene)
            try await heard.settle()
            XCTAssertTrue(scene.keyWindow === key, "\(event): the cover is never the key window")
        }
        try await heard.type("5", in: 0)
        XCTAssertEqual(heard.all(UITextField.self).map(\.text), ["705"])
        XCTAssertEqual(heard.all(UITextField.self).map(\.isFirstResponder), [true])
    }

    private struct TextBox: View {
        @State private var text = ""
        var body: some View { TextField("Weight", text: $text) }
    }

    func testAPopUpTheAppAskedForLeavesItShowing_US25_AC88() async throws {
        let cover = SwitcherCover(), scene = try scene()
        let answer = await cover.expectingPrompt {
            cover.send(.inactive, in: scene)
            XCTAssertNil(cover.window, "the pop-up is over the app itself")
            return true
        }
        XCTAssertTrue(answer)
        XCTAssertNil(cover.window, "answered, and not in front yet: no flash of the cover")
        cover.send(.active, in: scene)
        cover.send(.inactive, in: scene)
        XCTAssertNotNil(cover.window, "the next time it is covered")
        cover.send(.active, in: scene)
        await cover.expectingPrompt { cover.send(.inactive, in: scene); cover.send(.background, in: scene) }
        XCTAssertNotNil(cover.window, "left behind under a pop-up, it is covered")
        cover.send(.active, in: scene)
    }
}
