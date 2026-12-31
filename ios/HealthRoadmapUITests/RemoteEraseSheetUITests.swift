import XCTest

final class RemoteEraseSheetUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    /// Seconds from the app's start to the erase. A slow Mac needs most of them to open the sheet first.
    private let eraseAfter: TimeInterval = 90

    @MainActor
    private func launch() -> (XCUIApplication, Date) {
        let app = XCUIApplication()
        // Run the remote erase only on the demo record, never a real one.
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing", "--remote-erase-after", "\(Int(eraseAfter))"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        return (app, .now)
    }

    private func questions(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "onboarding.")).firstMatch
    }

    @MainActor
    private func holdPastTheErase(_ app: XCUIApplication, sheet: XCUIElement, since start: Date, _ what: String) {
        let landed = start.addingTimeInterval(eraseAfter + 6)
        while Date.now < landed {
            XCTAssertFalse(questions(app).exists, "\(what): the questions never show while the sheet is up")
            XCTAssertTrue(sheet.exists, "\(what): the sheet is still up")
            RunLoop.current.run(until: .now + 1)
        }
    }

    @MainActor
    private func questionsRise(_ app: XCUIApplication, _ what: String) {
        XCTAssertTrue(questions(app).waitForExistence(timeout: 5), "\(what): the questions rise once the sheet has closed")
        RunLoop.current.run(until: .now + 3)
        XCTAssertTrue(questions(app).exists, "\(what): the questions stay up")
        XCTAssertFalse(app.tabBars.buttons["My health"].isHittable, "\(what): the questions cover the tabs")
    }

    @MainActor
    func testAnEraseFromElsewhereWaitsForSettingsToClose_US25_AC16d() throws {
        let (app, start) = launch()
        let settings = app.buttons["Settings"].firstMatch
        for _ in 0..<12 where !settings.isHittable { app.swipeDown() }
        XCTAssertFalse(questions(app).exists, "the sheet opens before the erase lands")
        settings.tap()
        let bar = app.navigationBars["Settings"]
        XCTAssertTrue(bar.waitForExistence(timeout: 5), "the settings sheet")
        XCTAssertLessThan(Date.now.timeIntervalSince(start), eraseAfter - 2, "Settings opened before the erase")

        holdPastTheErase(app, sheet: bar, since: start, "Settings")
        bar.buttons["Done"].tap()
        questionsRise(app, "Settings")
    }

    @MainActor
    func testAnEraseFromElsewhereWaitsForTheAddSupplementSheetToClose_US25_AC16d() throws {
        let (app, start) = launch()
        let add = app.buttons.matching(NSPredicate(format: "label IN %@", ["Add a supplement", "Add another supplement"])).firstMatch
        for _ in 0..<20 where !(add.exists && add.isHittable) { app.swipeUp() }
        RunLoop.current.run(until: .now + 1) // the list at rest, so the tap lands on the row
        XCTAssertFalse(questions(app).exists, "the sheet opens before the erase lands")
        add.tap()
        let cancel = app.navigationBars.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 5), "the add supplement sheet")
        XCTAssertLessThan(Date.now.timeIntervalSince(start), eraseAfter - 2, "the sheet opened before the erase")

        holdPastTheErase(app, sheet: cancel, since: start, "add supplement")
        cancel.tap()
        questionsRise(app, "add supplement")
    }
}
