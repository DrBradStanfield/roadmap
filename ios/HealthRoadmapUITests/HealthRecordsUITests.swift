import XCTest

/// US-72 AC20, on the demo record (`--demo-record --demo-sample`, DEBUG only) and the demo's Health Records, never a
/// real one: Add medical records offers Apple Health first; its page imports the demo's three lab results, or with
/// none in Health Records says how to add a provider. Settings' Health Records row opens the same page.
final class HealthRecordsUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func launch(_ healthRecords: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing", healthRecords]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        return app
    }

    /// Upload labs, then Apple Health, then Import lab results.
    @MainActor
    private func importFromUpload(_ app: XCUIApplication) {
        let upload = app.buttons["Upload labs"].firstMatch
        for _ in 0..<20 where !(upload.exists && upload.isHittable) { app.swipeUp() }
        upload.tap()
        let source = app.buttons["labSource.appleHealth"]
        XCTAssertTrue(source.waitForExistence(timeout: 5), "Apple Health is the first source")
        source.tap()
        XCTAssertTrue(app.navigationBars["Apple Health"].waitForExistence(timeout: 5), "its page")
        let button = app.buttons["healthRecords.button"]
        XCTAssertEqual(button.label, "Import lab results")
        button.tap()
    }

    @MainActor
    func testTheDemosThreeLabResultsImport_US72_AC20() throws {
        let app = launch("--demo-health-records")
        importFromUpload(app)
        XCTAssertTrue(app.staticTexts["Imported 3 lab results."].waitForExistence(timeout: 15), "the count")
        let done = app.buttons["healthRecords.button"]
        XCTAssertEqual(done.label, "Done")
        done.tap()
        XCTAssertTrue(app.buttons["Upload labs"].firstMatch.waitForExistence(timeout: 5), "the sheet closed onto My health")
    }

    @MainActor
    func testNoLabResultsSaysHowToAddAProvider_US72_AC20() throws {
        let app = launch("--demo-health-records-empty")
        importFromUpload(app)
        XCTAssertTrue(app.staticTexts["No lab results found in Health Records."].waitForExistence(timeout: 15), "none found")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "To add your provider")).firstMatch.exists)
    }

    @MainActor
    func testSettingsHealthRecordsRowOpensTheSamePage_US72_AC20() throws {
        let app = launch("--demo-health-records-empty")
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5), "the settings sheet")
        let row = app.buttons["settings.healthRecords"]
        for _ in 0..<10 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()
        XCTAssertTrue(app.navigationBars["Apple Health"].waitForExistence(timeout: 5), "Add medical records at Apple Health's page")
        XCTAssertEqual(app.buttons["healthRecords.button"].label, "Import lab results")
    }
}
