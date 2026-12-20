import XCTest

/// US-25 AC16d (S16, S65): an erase from another device that lands while a sheet is up never
/// presents the questions under it; they rise once the sheet has closed, without a relaunch.
/// Runs on the demo record (`--demo-record --demo-sample`, DEBUG only), never a real one;
/// `--remote-erase-after` (DEBUG only, DemoRecord.swift) erases it as another device would.
///
/// Not covered here: a tab change or a return to the app raising questions that waited for a
/// presentation that does not report its close (a plan card's dialog, a document's preview, the
/// tour's tip, an alert). The demo sample offers none of them to drive, and every sheet that can be
/// opened on it reports its close, so its close, not the later look, would raise the questions.
final class RemoteEraseSheetUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    /// Seconds from launch to the erase: long enough to open the sheet first, even under load.
    /// The add supplement row is far down My health, and each swipe to it can take seconds.
    private var eraseAfter: TimeInterval = 20

    @MainActor
    private func launch() -> (XCUIApplication, Date) {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing", "--remote-erase-after", "\(Int(eraseAfter))"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        // My health shows once the parts are built, when the erase's clock starts, so the erase lands after this plus `eraseAfter`.
        return (app, .now)
    }

    /// Any of the new-user questions' controls (OnboardingView's `onboarding.*` identifiers).
    private func questions(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "onboarding.")).firstMatch
    }

    /// Holds `sheet` up until well after the erase has landed, checking the questions never show meanwhile.
    @MainActor
    private func holdPastTheErase(_ app: XCUIApplication, sheet: XCUIElement, since start: Date, _ what: String) {
        let landed = start.addingTimeInterval(eraseAfter + 6)
        while Date.now < landed {
            XCTAssertFalse(questions(app).exists, "\(what): the questions never show while the sheet is up")
            XCTAssertTrue(sheet.exists, "\(what): the sheet is still up")
            RunLoop.current.run(until: .now + 1)
        }
    }

    /// After the close: the questions rise within a few seconds, with no relaunch, and stay up.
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
        eraseAfter = 45
        let (app, start) = launch()
        let add = app.buttons.matching(NSPredicate(format: "label IN %@", ["Add a supplement", "Add another supplement"])).firstMatch
        for _ in 0..<20 where !(add.exists && add.isHittable) { app.swipeUp() }
        RunLoop.current.run(until: .now + 1) // the list at rest, so the tap lands on the row
        XCTAssertFalse(questions(app).exists, "the sheet opens before the erase lands")
        add.tap()
        // The sheet's Cancel (SupplementSheet), which no screen under it has.
        let cancel = app.navigationBars.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 5), "the add supplement sheet")
        XCTAssertLessThan(Date.now.timeIntervalSince(start), eraseAfter - 2, "the sheet opened before the erase")

        holdPastTheErase(app, sheet: cancel, since: start, "add supplement")
        cancel.tap()
        questionsRise(app, "add supplement")
    }
}
