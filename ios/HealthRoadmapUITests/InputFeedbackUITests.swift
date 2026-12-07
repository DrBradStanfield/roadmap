import XCTest

/// US-03 AC14 and US-02 AC19 on screen, on the demo record (`--demo-record`, DEBUG only), never a
/// real one: a blood pressure correction opens on the saved pair and saves with one number changed,
/// and a value sheet shows its range words while a number is typed. Keeps a screenshot of each sheet.
final class InputFeedbackUITests: XCTestCase {
    @MainActor
    private func open(_ metric: String, in app: XCUIApplication) {
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH[c] %@", metric)).firstMatch
        _ = row.waitForExistence(timeout: 15)
        for _ in 0..<12 where !(row.exists && row.isHittable) { app.swipeUp() }
        row.tap()
    }

    @MainActor
    private func addSheet(in app: XCUIApplication) {
        let first = app.buttons["Add your first value"].firstMatch
        let add = app.buttons["Add Data"].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 10) || add.exists, "the metric page offers an add")
        (first.exists ? first : add).tap()
    }

    @MainActor
    func testACorrectionOpensOnTheSavedPairAndRangeWordsShowWhileTyping_US03_AC14_US02_AC19() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--ui-testing"]
        app.launch()

        // A synthetic reading to correct.
        open("Blood pressure", in: app)
        addSheet(in: app)
        let systolic = app.textFields["Systolic"], diastolic = app.textFields["Diastolic"]
        XCTAssertTrue(systolic.waitForExistence(timeout: 5), "the blood pressure sheet")
        systolic.typeText("128")
        diastolic.tap()
        diastolic.typeText("82")
        app.navigationBars.buttons["Save"].tap()
        let replace = app.buttons["Replace it"]
        if replace.waitForExistence(timeout: 2) { replace.tap() }
        XCTAssertTrue(systolic.waitForNonExistence(timeout: 10), "saved")

        // Its correction opens on the pair.
        app.buttons["Show All Data"].firstMatch.tap()
        let value = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "128/82")).firstMatch
        XCTAssertTrue(value.waitForExistence(timeout: 10), "the saved reading")
        value.tap()
        XCTAssertTrue(systolic.waitForExistence(timeout: 5), "the correction sheet")
        XCTAssertEqual(systolic.value as? String, "128")
        XCTAssertEqual(diastolic.value as? String, "82")
        XCTAssertTrue(app.navigationBars.buttons["Save"].isEnabled, "Save is ready with nothing retyped")
        keepScreenshot(app.screenshot(), named: "bp-correct-prefilled")

        // One number changed, then Save.
        systolic.press(forDuration: 1.0)
        let selectAll = app.menuItems["Select All"]
        if selectAll.waitForExistence(timeout: 2) { selectAll.tap() }
        systolic.typeText(XCUIKeyboardKey.delete.rawValue)
        systolic.typeText("135")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "135/82")).firstMatch.waitForExistence(timeout: 10), "corrected, the diastolic kept")

        // A waist past its range says so while it is typed.
        app.terminate()
        app.launch()
        open("Waist", in: app)
        addSheet(in: app)
        let box = app.textFields.firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 5), "the value sheet")
        box.typeText("999")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "Max ")).firstMatch.waitForExistence(timeout: 3), "the range words, before Save")
        keepScreenshot(app.screenshot(), named: "waist-range-while-typing")
    }
}
