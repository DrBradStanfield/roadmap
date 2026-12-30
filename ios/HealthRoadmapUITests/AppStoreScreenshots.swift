import XCTest

final class AppStoreScreenshots: AppStoreTestCase {
    @MainActor
    func testTakeTheAppStoreScreenshots() throws {
        try openMyHealth(if: "APP_STORE_SHOTS")

        openWeight()
        shoot("3 trend")
        app.navigationBars["Weight"].buttons.firstMatch.tap()

        app.buttons["Sync"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Sync"].waitForExistence(timeout: 5), "the Sync screen")
        shoot("4 sync")
        app.navigationBars["Sync"].buttons["Done"].tap()

        scroll(weeklyCardio, to: 75)
        weeklyCardio.tap()
        // The runner is in full stride in the drawing's third step.
        Thread.sleep(forTimeInterval: 4.1)
        keepScreenshot(XCUIScreen.main.screenshot(), named: "2 guide")
        weeklyCardio.tap()

        scroll(bloodPressure, to: 67)
        shoot("1 my health")

        scroll(cholesterol, to: 330)
        app.buttons["Upload labs"].firstMatch.tap()
        pickReport()
        showValues().tap()
        shoot("5 lab review")
    }

    @MainActor
    private func shoot(_ name: String) {
        sleep(3) // the drawing plays and the scroll bar goes
        keepScreenshot(XCUIScreen.main.screenshot(), named: name)
    }
}
