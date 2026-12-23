import XCTest

/// US-82 AC13, on the demo record with a pretend Dropbox and lab reader (`DemoInbox`, DEBUG only).
final class InboxUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func launch(reports: Int, _ look: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--ui-testing", "--demo-inbox", "\(reports)"] + look
        app.launch()
        XCTAssertTrue(app.buttons["Settings"].firstMatch.waitForExistence(timeout: 20), "My health is up")
        return app
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let settings = app.buttons["Settings"].firstMatch
        for _ in 0..<12 where !settings.isHittable { app.swipeDown() }
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func inboxSwitch(_ app: XCUIApplication) -> XCUIElement {
        let row = app.switches["settings.inbox"].firstMatch
        XCTAssertTrue(scrollTo(row, in: app), "the Inbox switch")
        bringUp(row, in: app)
        return row
    }

    /// A tall row at the largest text size can be hittable while most of it is still below the screen.
    @MainActor
    private func bringUp(_ row: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<8 where row.frame.maxY > app.frame.maxY - 60 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
        }
    }

    @MainActor
    private func press(_ row: XCUIElement) { row.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap() }

    @MainActor
    private func turnOn(_ app: XCUIApplication) {
        openSettings(app)
        press(inboxSwitch(app))
        let accept = app.buttons["inbox.accept"]
        XCTAssertTrue(accept.waitForExistence(timeout: 5), "the card comes first")
        XCTAssertTrue(app.buttons["inbox.cancel"].exists)
        accept.tap()
        XCTAssertTrue(accept.waitForNonExistence(timeout: 5))
        expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: app.switches["settings.inbox"].firstMatch)
        waitForExpectations(timeout: 10)
        app.navigationBars["Settings"].buttons["Done"].tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForNonExistence(timeout: 5))
    }

    @MainActor
    private func button(_ app: XCUIApplication, _ label: String) -> XCUIElement { app.buttons[label].firstMatch }

    /// Nothing is offered once the check a launch makes has had time to end.
    @MainActor
    private func assertNothingIsOffered(_ app: XCUIApplication) {
        sleep(6)
        for label in ["Read them", "Read it", "Review", "OK"] { XCTAssertFalse(button(app, label).exists, label) }
    }

    /// The app's own container, found beside this runner's: simulators keep them all in one folder.
    private func inboxLists() -> [URL] {
        let apps = URL(fileURLWithPath: NSHomeDirectory()).deletingLastPathComponent()
        let homes = (try? FileManager.default.contentsOfDirectory(at: apps, includingPropertiesForKeys: nil)) ?? []
        return homes.map { $0.appending(path: "Library/Application Support/Demo Inbox/inbox.json") }
            .filter { FileManager.default.fileExists(atPath: $0.path(percentEncoded: false)) }
    }

    @MainActor
    func testTheInboxFromTheSwitchToTheLogOff_US82_AC13() throws {
        var app = launch(reports: 2)
        turnOn(app)
        let read = button(app, "Read them")
        XCTAssertTrue(read.waitForExistence(timeout: 10), "a backlog of two waits for the press")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Blood test 1.pdf, Blood test 2.pdf'")).firstMatch.exists)
        XCTAssertGreaterThanOrEqual(read.frame.height, 44)
        read.tap()
        let review = button(app, "Review")
        XCTAssertTrue(review.waitForExistence(timeout: 20), "both were read")
        review.tap()
        let save = button(app, "Save 4 values")
        XCTAssertTrue(save.waitForExistence(timeout: 10), "the review")
        XCTAssertTrue(button(app, "Don't add these").exists)
        XCTAssertFalse(app.buttons["Choose another file"].exists)
        save.tap()
        let done = button(app, "Done")
        XCTAssertTrue(done.waitForExistence(timeout: 15), "saved")
        done.tap()
        XCTAssertTrue(done.waitForNonExistence(timeout: 5))
        XCTAssertTrue(review.waitForNonExistence(timeout: 5), "the line went")
        XCTAssertEqual(inboxLists().count, 1, "the list is where this test looks for it")

        app.terminate()
        app = launch(reports: 2)
        assertNothingIsOffered(app)

        app.terminate()
        app = launch(reports: 3)
        XCTAssertTrue(button(app, "Review").waitForExistence(timeout: 20), "a new file is read by itself")
        button(app, "Review").tap()
        let decline = button(app, "Don't add these")
        XCTAssertTrue(decline.waitForExistence(timeout: 10))
        app.navigationBars.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(button(app, "Review").waitForExistence(timeout: 10), "Close keeps the results")
        button(app, "Review").tap()
        XCTAssertTrue(decline.waitForExistence(timeout: 10))
        decline.tap()
        XCTAssertTrue(decline.waitForNonExistence(timeout: 5))
        XCTAssertTrue(button(app, "Review").waitForNonExistence(timeout: 5))

        app.terminate()
        app = launch(reports: 3)
        assertNothingIsOffered(app)
        button(app, "Sync").tap()
        XCTAssertTrue(app.navigationBars["Sync"].waitForExistence(timeout: 5))
        XCTAssertTrue(scrollTo(button(app, "Disconnect from Dropbox"), in: app))
        button(app, "Disconnect from Dropbox").tap()
        XCTAssertTrue(scrollTo(button(app, "Disconnect"), in: app))
        button(app, "Disconnect").tap()
        XCTAssertTrue(button(app, "Disconnect from Dropbox").waitForNonExistence(timeout: 15))
        XCTAssertEqual(inboxLists(), [], "the list went with the cloud")
    }

    /// Opt-in: TEST_RUNNER_INBOX_SHOTS=<folder> writes every Inbox screen, light and at the largest text size.
    /// `InboxShots` draws them dark.
    @MainActor
    func testShootTheInboxScreens_US82_AC13() throws {
        guard let folder = ProcessInfo.processInfo.environment["INBOX_SHOTS"] else { throw XCTSkip("Set TEST_RUNNER_INBOX_SHOTS=<folder>.") }
        let largest = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        let looks = [("light", []), ("largest", largest)]
        func each(_ reports: Int, _ stage: (XCUIApplication, (String) throws -> Void) throws -> Void) throws {
            for (look, arguments) in looks {
                let app = launch(reports: reports, arguments)
                try stage(app) { name in
                    sleep(1)
                    try app.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: folder).appending(path: "\(name)-\(look).png"))
                }
                app.terminate()
            }
        }
        try each(2) { app, shoot in
            openSettings(app)
            let row = inboxSwitch(app)
            try shoot("1-switch-off")
            press(row)
            XCTAssertTrue(app.buttons["inbox.accept"].waitForExistence(timeout: 5))
            try shoot("2-card")
            app.swipeUp()
            app.swipeUp()
            try shoot("2-card-end")
            app.buttons["inbox.cancel"].tap()
            app.navigationBars["Settings"].buttons["Done"].tap()
            XCTAssertTrue(app.navigationBars["Settings"].waitForNonExistence(timeout: 5))
            XCTAssertTrue(scrollTo(button(app, "Upload labs"), in: app))
            button(app, "Upload labs").tap()
            XCTAssertTrue(scrollTo(app.buttons["labSource.inbox"], in: app))
            bringUp(app.buttons["labSource.inbox"], in: app)
            try shoot("3-chooser")
        }
        let app = launch(reports: 2)
        turnOn(app)
        XCTAssertTrue(button(app, "Read them").waitForExistence(timeout: 10))
        app.terminate()
        try each(2) { app, shoot in
            XCTAssertTrue(button(app, "Read them").waitForExistence(timeout: 20))
            try shoot("4-line-backlog")
            openSettings(app)
            _ = inboxSwitch(app)
            try shoot("5-switch-on")
        }
        let reading = launch(reports: 2)
        XCTAssertTrue(button(reading, "Read them").waitForExistence(timeout: 20))
        button(reading, "Read them").tap()
        usleep(900_000)
        try reading.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: folder).appending(path: "6-line-reading-light.png"))
        XCTAssertTrue(button(reading, "Review").waitForExistence(timeout: 20))
        reading.terminate()
        try each(2) { app, shoot in
            XCTAssertTrue(button(app, "Review").waitForExistence(timeout: 20))
            try shoot("7-line-review")
            button(app, "Review").tap()
            XCTAssertTrue(button(app, "Don't add these").waitForExistence(timeout: 10))
            try shoot("8-review")
            app.navigationBars.buttons["Close"].firstMatch.tap()
            XCTAssertTrue(button(app, "Review").waitForExistence(timeout: 10))
        }
    }
}
