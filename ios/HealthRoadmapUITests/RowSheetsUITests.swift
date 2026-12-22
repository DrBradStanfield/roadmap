import XCTest

/// US-73 AC17, on the demo record (`--demo-record --demo-sample`, DEBUG only), never a real one: on a fresh launch, the
/// first tap on a row of My health that opens a sheet opens it, and the sheet is still up 2 s later. One test per kind.
final class RowSheetsUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        return app
    }

    /// Scrolls until `row` is hittable and at rest, taps it, and checks the sheet named by `sheet` opens and stays.
    @MainActor
    private func firstOpenStays(_ row: XCUIElement, sheet: XCUIElement, in app: XCUIApplication, _ what: String) {
        // The list draws a row only near the screen, so it is found by scrolling.
        for _ in 0..<20 where !(row.exists && row.isHittable) { app.swipeUp() }
        var last = CGRect.null
        for _ in 0..<20 {
            if row.isHittable, row.frame == last { break }
            last = row.isHittable ? row.frame : .null
            RunLoop.current.run(until: .now + 0.25)
        }
        XCTAssertTrue(row.isHittable, "\(what): the row at rest")
        row.tap()
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "\(what): its sheet opens")
        RunLoop.current.run(until: .now + 2)
        XCTAssertTrue(sheet.exists, "\(what): its sheet is still up")
    }

    @MainActor
    func testAddAnotherSupplementOpensItsSheetFirstTime_US73_AC17() throws {
        let app = launch()
        firstOpenStays(app.buttons.matching(NSPredicate(format: "label IN %@", ["Add a supplement", "Add another supplement"])).firstMatch, sheet: app.navigationBars.firstMatch, in: app, "add supplement")
    }

    @MainActor
    func testASupplementRowOpensItsSheetFirstTime_US73_AC17() throws {
        let app = launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Vitamin D3, Since")).firstMatch
        firstOpenStays(row, sheet: app.navigationBars.firstMatch, in: app, "supplement")
    }

    /// US-06 AC27: a refused dose's words go once the dose or the unit changes, before the next Save.
    @MainActor
    func testARefusedDosesWordsGoWhenTheDoseOrUnitChanges_US06_AC27() throws {
        let app = launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Vitamin D3, Since")).firstMatch
        firstOpenStays(row, sheet: app.navigationBars["Vitamin D3"], in: app, "supplement")
        let dose = app.textFields["Dose"].firstMatch, save = app.buttons["Save"].firstMatch
        let words = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Enter a dose greater than 0")).firstMatch
        dose.tap()
        dose.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + "0")
        save.tap()
        XCTAssertTrue(words.waitForExistence(timeout: 5), "0 is refused")
        dose.typeText(".")
        XCTAssertTrue(words.waitForNonExistence(timeout: 3), "a changed dose clears the words")

        save.tap()
        XCTAssertTrue(words.waitForExistence(timeout: 5), "still 0: refused again")
        let unit = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Unit")).firstMatch
        unit.tap()
        let other = app.buttons["mg"].firstMatch
        XCTAssertTrue(other.waitForExistence(timeout: 5), "the units open")
        other.tap()
        XCTAssertTrue(words.waitForNonExistence(timeout: 3), "a changed unit clears the words")
    }

    @MainActor
    func testAMedicineRowOpensItsSheetFirstTime_US73_AC17() throws {
        let app = launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Statin")).firstMatch
        firstOpenStays(row, sheet: app.navigationBars.firstMatch, in: app, "medicine")
    }

    @MainActor
    func testAQuestionCardOpensItsSheetFirstTime_US73_AC17() throws {
        let app = launch()
        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "How do I lower my ApoB?")).firstMatch
        firstOpenStays(row, sheet: app.navigationBars.firstMatch, in: app, "question card")
    }
}
