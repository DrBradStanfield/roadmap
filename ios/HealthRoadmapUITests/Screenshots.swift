import XCTest

extension XCTestCase {
    func keepScreenshot(_ screenshot: XCUIScreenshot, named name: String) {
        let shot = XCTAttachment(screenshot: screenshot)
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    @MainActor
    func snap(_ app: XCUIApplication, _ name: String) {
        keepScreenshot(app.screenshot(), named: name)
    }

    /// The row that opens the sheet. The due line above it starts with the same word and only scrolls (US-73 AC30).
    @MainActor
    func colorectalRow(_ app: XCUIApplication) -> XCUIElement {
        app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@ AND NOT label CONTAINS %@", "Colorectal", "is due")).firstMatch
    }

    /// Allow up to 30 swipes because the page is several times longer at the largest text size.
    @MainActor
    func scrollTo(_ element: XCUIElement, in app: XCUIApplication) -> Bool {
        _ = element.waitForExistence(timeout: 5)
        for _ in 0..<30 where !(element.exists && element.isHittable) { app.swipeUp() }
        return element.exists && element.isHittable
    }
}

class HealthRecordsTestCase: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    func launch(_ healthRecords: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        if let healthRecords { app.launchArguments.append(healthRecords) }
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        return app
    }
}
