import XCTest

final class ValueHistoryUITests: XCTestCase {
    /// The demo record only, never a real one.
    @MainActor
    func testANumberInTheOtherUnitIsAskedAboutThenRemovedFromTheHistory_US03_AC8_US04_AC12() throws {
        continueAfterFailure = false
        let (app, box) = addSheet()
        box.typeText("130")
        let change = app.buttons["Change to mg/dL"].firstMatch
        XCTAssertTrue(change.waitForExistence(timeout: 5), "the button")
        XCTAssertTrue(app.staticTexts["Is this in mg/dL?"].exists, "the question")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "Max ")).firstMatch.exists, "the limit's words stay")
        XCTAssertFalse(app.navigationBars.buttons["Save"].isEnabled, "Save waits while the number is outside the limits (US-02 AC26)")
        keepScreenshot(app.screenshot(), named: "wrong-unit-asked")
        change.tap()
        XCTAssertTrue(change.waitForNonExistence(timeout: 5), "the question goes")
        XCTAssertEqual(box.value as? String, "130", "the digits stay")
        XCTAssertTrue(app.staticTexts["mg/dL"].exists, "the unit changed")
        keepScreenshot(app.screenshot(), named: "wrong-unit-changed")
        saveThenShowAll(app, box)
        let value = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "130 mg/dL")).firstMatch
        XCTAssertTrue(value.waitForExistence(timeout: 10), "the saved value")
        let hint = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Swipe left on a value to remove it.")).firstMatch
        for _ in 0..<8 where !hint.exists { app.swipeUp() }
        XCTAssertTrue(hint.waitForExistence(timeout: 5))
        for _ in 0..<8 where !value.isHittable { app.swipeDown() }
        let day = value.label.components(separatedBy: "mg/dL, ").last ?? ""

        value.swipeLeft()
        let remove = app.buttons["Remove, \(day)"].firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout: 5), "Remove is named with its day, \(day)")
        XCTAssertTrue(app.buttons["Correct, \(day)"].firstMatch.exists, "beside Correct")
        keepScreenshot(app.screenshot(), named: "history-swiped")
        remove.tap()
        let confirm = app.buttons["Remove this value"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "it asks once")
        keepScreenshot(app.screenshot(), named: "remove-asked")
        XCTAssertTrue(app.staticTexts["LDL cholesterol 130 mg/dL, \(day). It will stop counting towards your plan. Your record keeps it, marked as an error."].exists)
        let keep = app.buttons["Keep it"].firstMatch
        XCTAssertTrue(keep.exists, "both approved buttons show")
        keep.tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 5))
        XCTAssertTrue(value.exists, "kept")

        value.swipeLeft()
        XCTAssertTrue(remove.waitForExistence(timeout: 5))
        remove.tap()
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()
        let struck = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Kept as a mistake: 130 mg/dL, \(day)")).firstMatch
        XCTAssertTrue(struck.waitForExistence(timeout: 10), "the row stays, struck through")
        keepScreenshot(app.screenshot(), named: "removed")
    }

    @MainActor
    func testACorrectionInTheOtherUnitKeepsItsDigits_US03_AC8() throws {
        continueAfterFailure = false
        let (app, box) = addSheet()
        box.typeText("3.2")
        saveThenShowAll(app, box)
        let value = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "3.2 mmol/L")).firstMatch
        XCTAssertTrue(value.waitForExistence(timeout: 10), "the saved value")
        value.tap()
        XCTAssertTrue(box.waitForExistence(timeout: 5), "the correction")
        box.typeText("130")
        let change = app.buttons["Change to mg/dL"].firstMatch
        XCTAssertTrue(change.waitForExistence(timeout: 5))
        change.tap()
        XCTAssertTrue(change.waitForNonExistence(timeout: 5), "the question goes")
        XCTAssertEqual(box.value as? String, "130", "the digits stay")
        keepScreenshot(app.screenshot(), named: "correction-unit-changed")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "130 mg/dL")).firstMatch.waitForExistence(timeout: 10), "read in the unit shown")
    }

    @MainActor
    private func addSheet() -> (XCUIApplication, XCUIElement) {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--ui-testing"]
        app.launch()

        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH[c] %@", "LDL")).firstMatch
        _ = row.waitForExistence(timeout: 15)
        for _ in 0..<12 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()
        let add = app.buttons["Add Data"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        let box = app.textFields.firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 5), "the value sheet")
        return (app, box)
    }

    @MainActor
    private func saveThenShowAll(_ app: XCUIApplication, _ box: XCUIElement) {
        app.navigationBars.buttons["Save"].tap()
        let replace = app.buttons["Replace it"]
        if replace.waitForExistence(timeout: 2) { replace.tap() }
        XCTAssertTrue(box.waitForNonExistence(timeout: 10), "saved")
        app.buttons["Show All Data"].firstMatch.tap()
    }
}
