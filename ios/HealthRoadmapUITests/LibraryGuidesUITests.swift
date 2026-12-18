import XCTest

/// US-77 AC42, on the demo record (`--demo-record --demo-sample`, DEBUG only), never a real one: the Guides row at
/// the foot of My health opens the list of every guide in its groups; a guide opens from it, Back returns to the
/// list, and Back again to My health. Keeps a picture of each step.
final class LibraryGuidesUITests: XCTestCase {
    @MainActor
    func testTheGuidesRowOpensEveryGuideAndBackReturns_US77_AC42() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()

        let row = app.buttons["Guides"]
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health has drawn")
        for _ in 0..<40 where !(row.exists && row.isHittable) { app.swipeUp() }
        XCTAssertTrue(row.isHittable, "the Guides row at the foot of My health")
        app.swipeUp() // to the very foot, the disclaimer under the row
        keepScreenshot(app.screenshot(), named: "iphone-guides-1-row")
        row.tap()

        XCTAssertTrue(app.navigationBars["Guides"].waitForExistence(timeout: 5), "the list of guides")
        for group in ["Heart and metabolism", "Everyday", "Screening", "Getting care"] {
            let heading = app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", group)).firstMatch
            for _ in 0..<6 where !heading.exists { app.swipeUp() }
            XCTAssertTrue(heading.exists, group)
        }
        for _ in 0..<6 { app.swipeDown() }
        keepScreenshot(app.screenshot(), named: "iphone-guides-2-list")

        let urgent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "When to seek urgent care")).firstMatch
        for _ in 0..<6 where !(urgent.exists && urgent.isHittable) { app.swipeUp() }
        urgent.tap()
        XCTAssertTrue(app.navigationBars["When to seek urgent care"].waitForExistence(timeout: 5), "the guide opens")
        keepScreenshot(app.screenshot(), named: "iphone-guides-3-urgent-care")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Guides"].waitForExistence(timeout: 5), "Back returns to the list")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(row.waitForExistence(timeout: 5), "Back again returns to My health")
        XCTAssertFalse(app.navigationBars["Guides"].exists)
    }
}
