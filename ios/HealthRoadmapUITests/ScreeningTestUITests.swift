import XCTest

final class ScreeningTestUITests: XCTestCase {
    /// The demo record only, never a real one.
    @MainActor
    func testADragAfterNextKeepsTheChosenMonth_US77_AC55() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Colorectal")).firstMatch
        _ = row.waitForExistence(timeout: 20)
        for _ in 0..<20 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()

        let add = app.buttons["Add a test"].firstMatch
        XCTAssertTrue(app.navigationBars["Colorectal"].waitForExistence(timeout: 5), "the screening sheet")
        for _ in 0..<4 where !(add.exists && add.isHittable) { app.swipeUp() }
        add.tap()
        app.buttons["FIT test (annual)"].firstMatch.tap()
        let wheel = app.pickerWheels.firstMatch
        XCTAssertTrue(wheel.waitForExistence(timeout: 5), "the month")
        XCTAssertTrue(app.staticTexts["When was the test?"].exists, "one heading for the month")
        let month = try XCTUnwrap(wheel.value as? String)
        let onWheel = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: wheel.frame.midX, dy: wheel.frame.midY))
        tapNext(app)

        let chosen = app.buttons[month].firstMatch
        XCTAssertTrue(chosen.waitForExistence(timeout: 5), "the month is one row, \(month)")
        XCTAssertTrue(wheel.waitForNonExistence(timeout: 5), "no wheel to brush")
        keepScreenshot(app.screenshot(), named: "month-chosen")
        onWheel.press(forDuration: 0.05, thenDragTo: onWheel.withOffset(CGVector(dx: 0, dy: -150)))
        XCTAssertTrue(chosen.exists, "still \(month)")

        app.buttons["Normal"].firstMatch.tap()
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Latest test"].firstMatch.waitForExistence(timeout: 10), "back on the sheet")
        XCTAssertTrue(latest(app, says: month).waitForExistence(timeout: 5), "the month chosen is the month saved")
        let plan = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Colorectal screening")).firstMatch
        XCTAssertTrue(plan.waitForExistence(timeout: 5), "the plan's line")
        XCTAssertGreaterThanOrEqual(plan.frame.minY, app.navigationBars.firstMatch.frame.maxY, "the sheet is back at its top")
        keepScreenshot(app.screenshot(), named: "test-saved")

        let edit = app.buttons["Edit"].firstMatch
        for _ in 0..<4 where !(edit.exists && edit.isHittable) { app.swipeUp() }
        edit.tap()
        XCTAssertTrue(chosen.waitForExistence(timeout: 5), "an edit opens with the month as a row")
        XCTAssertTrue(app.navigationBars.buttons["Save"].isEnabled)
        chosen.tap()
        XCTAssertTrue(wheel.waitForExistence(timeout: 5), "a tap opens the wheel again")
        XCTAssertFalse(app.navigationBars.buttons["Save"].isEnabled, "Save waits for Next")
        wheel.swipeUp()
        let other = try XCTUnwrap(wheel.value as? String)
        XCTAssertNotEqual(other, month)
        tapNext(app)
        XCTAssertTrue(app.buttons[other].waitForExistence(timeout: 5), "the new month")
        XCTAssertTrue(app.buttons["Normal"].firstMatch.isSelected, "the result is kept")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(latest(app, says: other).waitForExistence(timeout: 10), "the new month is saved")
    }

    @MainActor
    func testReopeningTheWheelAtHalfHeightShowsNext_US77_AC55() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Colorectal")).firstMatch
        _ = row.waitForExistence(timeout: 20)
        for _ in 0..<20 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()
        let bar = app.navigationBars["Colorectal"]
        XCTAssertTrue(bar.waitForExistence(timeout: 5), "the screening sheet")
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: 5))
        edit.tap()
        let month = app.buttons.matching(NSPredicate(format: "label MATCHES %@", "[A-Z][a-z]+ 20[0-9]{2}")).firstMatch
        XCTAssertTrue(month.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(app.navigationBars["Edit test"].frame.minY, app.frame.height * 0.3, "the sheet is at half height")
        month.tap()
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForExistence(timeout: 5))
        let next = app.buttons["Next"].firstMatch
        let shows = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in next.exists && next.isHittable && next.frame.maxY <= app.frame.maxY }, object: nil)
        let seen = XCTWaiter.wait(for: [shows], timeout: 4)
        keepScreenshot(app.screenshot(), named: "wheel-half-height")
        XCTAssertEqual(seen, .completed, "Next shows without a scroll")
    }

    @MainActor
    func testAnAbnormalFITAsksUnderTheResultAndTheRowSaysTheAnswer_US77_AC57() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Colorectal")).firstMatch
        _ = row.waitForExistence(timeout: 20)
        for _ in 0..<20 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()
        let add = app.buttons["Add a test"].firstMatch
        XCTAssertTrue(app.navigationBars["Colorectal"].waitForExistence(timeout: 5), "the screening sheet")
        for _ in 0..<4 where !(add.exists && add.isHittable) { app.swipeUp() }
        add.tap()
        app.buttons["FIT test (annual)"].firstMatch.tap()
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForExistence(timeout: 5), "the month")
        tapNext(app)
        app.buttons["Abnormal"].firstMatch.tap()
        app.navigationBars.buttons["Save"].tap()

        let question = app.buttons["Colonoscopy status"].firstMatch
        XCTAssertTrue(app.staticTexts["Latest test"].firstMatch.waitForExistence(timeout: 10), "back on the sheet")
        XCTAssertTrue(question.waitForExistence(timeout: 5), "asked with the result, before a scroll")
        let result = app.staticTexts["Result, Abnormal"].firstMatch
        XCTAssertGreaterThan(question.frame.minY, result.frame.minY, "under the result")
        XCTAssertLessThan(question.frame.maxY, app.buttons["Edit"].firstMatch.frame.minY + 1, "in the latest test's card")
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Colonoscopy status")).count, 1, "asked once")
        snap(app, "question under result")
        question.tap()
        app.buttons["Scheduled"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["When is the colonoscopy scheduled?"].firstMatch.waitForExistence(timeout: 5), "its date follows it")
        app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "When is the colonoscopy scheduled?")).firstMatch.tap()
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForExistence(timeout: 5), "its month")
        app.pickerWheels.firstMatch.swipeUp()
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.pickerWheels.firstMatch.waitForNonExistence(timeout: 5), "the month is saved")
        app.navigationBars.buttons["Done"].firstMatch.tap()
        let answered = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Abnormal · colonoscopy scheduled")).firstMatch
        XCTAssertTrue(answered.waitForExistence(timeout: 5), "the My health row repeats the answer")
        snap(app, "row says scheduled")
    }

    @MainActor
    private func latest(_ app: XCUIApplication, says month: String) -> XCUIElement {
        app.staticTexts["Date of last screening, \(month)"].firstMatch
    }

    @MainActor
    private func tapNext(_ app: XCUIApplication) {
        let next = app.buttons["Next"].firstMatch
        for _ in 0..<3 where !(next.exists && next.isHittable) {
            let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.7))
            edge.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.4)))
        }
        next.tap()
    }
}
