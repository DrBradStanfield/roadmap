import XCTest

/// Apple App Review 1.4.1 requires the education notice and source citations in these places.
final class ReviewPlacementUITests: XCTestCase {
    private let educationLine = "For education only, not medical advice. Talk to your doctor before you change anything about your health or medicines."

    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testChatsEmptyStateShowsTheEducationLine_US25_AC10b() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES"]
        app.launch()
        openChat(app)
        let line = app.staticTexts[educationLine]
        XCTAssertTrue(line.waitForExistence(timeout: 5), "the education line in the empty chat")
        XCTAssertTrue(line.isHittable, "on screen, not scrolled away")
        XCTAssertLessThan(line.frame.maxY, app.textFields["Ask a question"].firstMatch.frame.minY, "above the question box")
        keepScreenshot(app.screenshot(), named: "chat empty")
    }

    @MainActor
    func testTheDoctorNoteUnderTheQuestionBox_US52_AC22() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES"]
        app.launch()
        openChat(app)
        let note = app.staticTexts["Always discuss with your doctor"]
        let box = app.textFields["Ask a question"].firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 5), "the doctor note in Chat")
        XCTAssertTrue(note.isHittable, "on screen")
        XCTAssertGreaterThan(note.frame.minY, box.frame.maxY, "below the question box")
        box.tap()
        box.typeText("Is my LDL high")
        XCTAssertTrue(note.exists, "still there with a question typed")
        keepScreenshot(app.screenshot(), named: "chat doctor note")
    }

    @MainActor
    func testChatConsentLeadsWithTheDoctorLine_US52_AC6h() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES", "-consent.chat.v2", "NO"]
        app.launch()
        let chat = app.tabBars.buttons["Chat"]
        XCTAssertTrue(chat.waitForExistence(timeout: 15), "the tabs, not onboarding")
        chat.tap()
        let heading = app.staticTexts["Before you chat"]
        XCTAssertTrue(heading.waitForExistence(timeout: 5), "the consent screen")
        let line = app.staticTexts["This app is educational and is not medical advice. Always discuss your health with your doctor."]
        XCTAssertTrue(line.exists, "the doctor line on the consent screen")
        let sent = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Your questions, the earlier messages'")).firstMatch
        XCTAssertLessThanOrEqual(heading.frame.maxY, line.frame.minY + 1, "under the heading")
        XCTAssertLessThanOrEqual(line.frame.maxY, sent.frame.minY + 1, "before what is sent")
    }

    /// Use the fictional sample record in Application Support/Demo/health-roadmap.json.
    @MainActor
    func testShootTheReviewPlacements() throws {
        guard ProcessInfo.processInfo.environment["REVIEW_SHOTS"] == "1" else {
            throw XCTSkip("Set TEST_RUNNER_REVIEW_SHOTS=1 with the Demo folder seeded.")
        }
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--ui-testing"]
        // Set it as TEST_RUNNER_REVIEW_TEXT_SIZE, e.g. UICTContentSizeCategoryAccessibilityXXXL.
        let textSize = ProcessInfo.processInfo.environment["REVIEW_TEXT_SIZE"]
        if let textSize { app.launchArguments += ["-UIPreferredContentSizeCategoryName", textSize] }
        app.launch()
        let myHealth = app.tabBars.buttons["My health"]
        XCTAssertTrue(myHealth.waitForExistence(timeout: 15), "the tabs, not onboarding")
        myHealth.tap()

        let cited = app.descendants(matching: .any).matching(NSPredicate(format:
            "identifier == 'plan.sourcesMark' OR (identifier == 'plan.suggestion' AND label CONTAINS 'Has sources')")).firstMatch
        for _ in 0..<40 where !(cited.exists && cited.isHittable) { app.swipeUp() }
        XCTAssertTrue(cited.isHittable, "a card that cites sources marks it while closed")
        print("REVIEW_SHOTS sources mark found by identifier: \(cited.identifier)")
        if textSize != nil {
            // At accessibility sizes the mark can sit behind the tab bar.
            let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
            middle.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)),
                         withVelocity: XCUIGestureVelocity(300), thenHoldForDuration: 0.5)
        }
        sleep(1)
        // On an iPad an iPhone app sits in a window, and its own shot is cut.
        keepScreenshot(XCUIScreen.main.screenshot(), named: "card sources")
        if textSize != nil { return }

        let foot = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Disclaimer'")).firstMatch
        for _ in 0..<25 where !(foot.exists && foot.isHittable) { app.swipeUp() }
        XCTAssertTrue(foot.isHittable, "the disclaimer at the foot of My health")
        sleep(1)
        keepScreenshot(XCUIScreen.main.screenshot(), named: "my health foot")

        openChat(app)
        XCTAssertTrue(app.staticTexts[educationLine].waitForExistence(timeout: 5), "the education line in the empty chat")
        sleep(1)
        keepScreenshot(XCUIScreen.main.screenshot(), named: "chat empty")
    }

    @MainActor
    private func openChat(_ app: XCUIApplication) {
        let chat = app.tabBars.buttons["Chat"]
        XCTAssertTrue(chat.waitForExistence(timeout: 15), "the tabs, not onboarding")
        chat.tap()
        // Agreeing sends nothing until a question is asked.
        let agree = app.buttons["Agree and continue"]
        if agree.waitForExistence(timeout: 3) { agree.tap() }
    }
}
