import XCTest

/// US-72 AC20, on the demo record (`--demo-record --demo-sample`, DEBUG only) and the demo's Health Records, never a
/// real one: Add medical records offers Apple Health first; its page imports the demo's three lab results, or with
/// none in Health Records says how to add a provider. Settings' Health Records row opens the same page.
final class HealthRecordsUITests: HealthRecordsTestCase {
    @MainActor
    private func openUpload(_ app: XCUIApplication) {
        let upload = app.buttons["Upload labs"].firstMatch
        for _ in 0..<20 where !(upload.exists && upload.isHittable) { app.swipeUp() }
        upload.tap()
        XCTAssertTrue(app.navigationBars["Add medical records"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testUnavailableFromBothEntryPoints_US72_AC21() {
        let app = launch()
        openUpload(app)
        let source = app.buttons["labSource.appleHealth"]
        let photos = app.buttons["labSource.photos"]
        for _ in 0..<5 where !(source.exists && source.isHittable) { app.swipeUp() }
        XCTAssertTrue(source.isHittable)
        XCTAssertTrue(photos.exists)
        XCTAssertGreaterThan(source.frame.minY, photos.frame.minY)
        XCTAssertTrue(source.label.contains("Not available on this iPhone") || source.value as? String == "Not available on this iPhone")
        source.tap()
        checkUnavailableAndFinish(app)
        let settings = app.buttons["Settings"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        let row = app.buttons["settings.healthRecords"]
        for _ in 0..<10 where !(row.exists && row.isHittable) { app.swipeUp() }
        XCTAssertTrue(row.label.contains("Health Records"))
        XCTAssertTrue(row.label.contains("Not available on this iPhone") || row.value as? String == "Not available on this iPhone")
        row.tap()
        checkUnavailableAndFinish(app)
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func checkUnavailableAndFinish(_ app: XCUIApplication) {
        let message = app.staticTexts["healthRecords.unavailable"]
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertEqual(message.label, "Health Records is not available on this iPhone. Apple offers it in the US, Canada and the UK.")
        XCTAssertFalse(app.buttons["healthRecords.button"].exists)
        XCTAssertFalse(app.staticTexts["healthRecords.outcome"].exists)
        XCTAssertFalse(app.staticTexts["healthRecords.medicineOutcome"].exists)
        let done = app.buttons["healthRecords.done"]
        XCTAssertEqual(done.label, "Done")
        if !done.isHittable { app.swipeUp() }
        done.tap()
    }

    @MainActor
    private func importFromUpload(_ app: XCUIApplication) {
        openUpload(app)
        let source = app.buttons["labSource.appleHealth"]
        XCTAssertTrue(source.waitForExistence(timeout: 5), "Apple Health is the first source")
        source.tap()
        XCTAssertTrue(app.navigationBars["Apple Health"].waitForExistence(timeout: 5), "its page")
        XCTAssertTrue(app.descendants(matching: .any)["healthRecords.picture"].exists)
        let button = app.buttons["healthRecords.button"]
        XCTAssertEqual(button.label, "Import from Health Records")
        XCTAssertFalse(app.buttons["healthRecords.done"].exists)
        button.tap()
    }

    @MainActor
    func testOneTapImportsThreeLabResultsAndFourMedicines_US72_AC20() throws {
        let app = launch("--demo-health-records")
        importFromUpload(app)
        XCTAssertTrue(app.staticTexts["Imported 3 lab results."].waitForExistence(timeout: 15), "the count")
        XCTAssertTrue(app.staticTexts["Imported 4 medicines."].waitForExistence(timeout: 15))
        let list = app.descendants(matching: .any)["healthRecords.list"]
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        for name in ["LDL cholesterol", "HbA1c", "Creatinine"] {
            XCTAssertTrue(list.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", name + " · ")).firstMatch.exists)
        }
        XCTAssertFalse(app.buttons["healthRecords.button"].exists)
        let done = app.buttons["healthRecords.done"]
        XCTAssertEqual(done.label, "Done")
        if !done.isHittable { app.swipeUp() }
        done.tap()
        XCTAssertTrue(app.buttons["Upload labs"].firstMatch.waitForExistence(timeout: 5), "the sheet closed onto My health")
    }

    @MainActor
    func testNoLabResultsSaysHowToAddAProvider_US72_AC20() throws {
        let app = launch("--demo-health-records-empty")
        importFromUpload(app)
        XCTAssertTrue(app.staticTexts["No lab results found in Health Records."].waitForExistence(timeout: 15), "none found")
        XCTAssertTrue(app.staticTexts["No medicines found in Health Records."].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["healthRecords.done"].exists)
        XCTAssertTrue(app.buttons["healthRecords.button"].isEnabled)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "To add your provider")).firstMatch.exists)
    }

    @MainActor
    func testUnreadableResultsOfferDoneWithoutProviderSteps_US72_AC20() {
        let app = launch("--demo-health-records-unreadable")
        importFromUpload(app)
        let outcome = app.staticTexts["healthRecords.outcome"]
        XCTAssertTrue(outcome.waitForExistence(timeout: 15))
        XCTAssertEqual(outcome.label, "No new lab results to add.")
        XCTAssertTrue(app.staticTexts["The results in Health Records are already in your record, or are not ones this app reads yet."].exists)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "To add your provider")).firstMatch.exists)
        XCTAssertTrue(app.staticTexts["No medicines found in Health Records."].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["healthRecords.button"].isEnabled)
        XCTAssertEqual(app.buttons["healthRecords.done"].label, "Done")
    }

    @MainActor
    func testSettingsHealthRecordsRowOpensTheSamePage_US72_AC20() throws {
        let app = launch("--demo-health-records")
        app.buttons["Settings"].firstMatch.tap()
        let settings = app.navigationBars["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        for headline in ["Imported 3 lab results.", "Your lab results from Health Records are already in your blood tests."] {
            let row = app.buttons["settings.healthRecords"]
            for _ in 0..<10 where !(row.exists && row.isHittable) { app.swipeUp() }
            row.tap()
            XCTAssertTrue(app.navigationBars["Apple Health"].waitForExistence(timeout: 5))
            let button = app.buttons["healthRecords.button"]
            XCTAssertEqual(button.label, "Import from Health Records")
            button.tap()
            XCTAssertTrue(app.staticTexts[headline].waitForExistence(timeout: 15))
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "To add your provider")).firstMatch.exists)
            XCTAssertTrue(button.waitForNonExistence(timeout: 15))
            let done = app.buttons["healthRecords.done"]
            XCTAssertEqual(done.label, "Done")
            if !done.isHittable { app.swipeUp() }
            done.tap()
            XCTAssertTrue(settings.waitForExistence(timeout: 5), "Done pops back to Settings")
        }
    }
}
