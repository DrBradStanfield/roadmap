import XCTest

/// Turn off “Connect Hardware Keyboard” so the simulator shows the software keyboard.
/// Sending reaches the real chat server.
final class ChatKeyboardUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    private func openChat() -> (XCUIApplication, XCUIElement) {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES"]
        app.launch()
        let chat = app.tabBars.buttons["Chat"]
        XCTAssertTrue(chat.waitForExistence(timeout: 15), "the tabs, not onboarding")
        chat.tap()
        let agree = app.buttons["Agree and continue"]
        if agree.waitForExistence(timeout: 3) { agree.tap() }
        let field = app.textViews["Ask a question"].exists ? app.textViews["Ask a question"] : app.textFields["Ask a question"]
        XCTAssertTrue(field.waitForExistence(timeout: 5), "the question box")
        return (app, field)
    }

    @MainActor
    private func type(_ text: String, into field: XCUIElement, of app: XCUIApplication) {
        let myHealth = app.tabBars.buttons["My health"].frame
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5),
                      "the software keyboard shows (turn off Connect Hardware Keyboard)")
        field.typeText(text)
        // The keyboard can report a frame below the screen for a moment after typing.
        let onScreen = NSPredicate { _, _ in
            let keyboard = app.keyboards.firstMatch.frame
            return keyboard.minY < app.frame.maxY - 100 && keyboard.maxY <= app.frame.maxY + 1
        }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: onScreen, object: nil)], timeout: 10), .completed,
                       "the keyboard is on screen: \(app.keyboards.firstMatch.frame)")
        // isHittable ignores the keyboard's window, so check with a tap.
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: myHealth.midX, dy: myHealth.midY)).tap()
        XCTAssertFalse(app.buttons["Settings"].firstMatch.waitForExistence(timeout: 2), "the keyboard covers the tab bar: My health did not open")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard is still up")
        keepScreenshot(app.screenshot(), named: "keyboard up")
    }

    @MainActor
    private func assertKeyboardDownAndTabsBack(_ app: XCUIApplication) {
        let gone = NSPredicate(format: "count == 0")
        let wait = XCTNSPredicateExpectation(predicate: gone, object: app.keyboards)
        XCTAssertEqual(XCTWaiter.wait(for: [wait], timeout: 5), .completed, "the keyboard went down")
        XCTAssertTrue(app.tabBars.buttons["My health"].isHittable, "My health is one tap away")
        app.tabBars.buttons["My health"].tap()
        XCTAssertTrue(app.buttons["Settings"].firstMatch.waitForExistence(timeout: 5), "one tap opens My health")
    }

    @MainActor
    func testSendingLowersTheKeyboard_US52_AC6c() throws {
        let (app, field) = openChat()
        type("What is a normal resting heart rate?", into: field, of: app)
        app.buttons["Send"].tap()
        assertKeyboardDownAndTabsBack(app)
        keepScreenshot(app.screenshot(), named: "after send")
    }

    @MainActor
    func testDraggingTheConversationLowersTheKeyboard_US52_AC6c() throws {
        let (app, field) = openChat()
        type("Still typing", into: field, of: app)
        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25))
        let lower = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9))
        top.press(forDuration: 0.05, thenDragTo: lower)
        assertKeyboardDownAndTabsBack(app)
        keepScreenshot(app.screenshot(), named: "after drag")
    }
}
