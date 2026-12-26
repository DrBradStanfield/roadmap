import XCTest

final class RowSheetsUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        // Use the demo record (DEBUG only), never a real one.
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20),
                      "My health is up")
        return app
    }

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

    @MainActor
    func testADoseSavedAfterABrandIsTypedKeepsTheBrand_US80_AC29() throws {
        let app = launch()
        let row = { (name: String) in app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "\(name), Since")).firstMatch }
        let brand = app.textFields["supplements.whichOne"].firstMatch, dose = app.textFields["Dose"].firstMatch
        let tick = app.buttons.matching(NSPredicate(format: "identifier == %@ AND label == %@", "supplements.tick", "Creatine")).firstMatch
        for _ in 0..<20 where !(tick.exists && tick.isHittable) { app.swipeUp() }
        XCTAssertTrue(tick.exists, "the suggested list")
        tick.tap()
        XCTAssertTrue(brand.waitForExistence(timeout: 5), "the ticked row asks which one")
        if !brand.isHittable { app.swipeUp() }
        brand.tap()
        brand.typeText("Brand X")
        firstOpenStays(row("Creatine"), sheet: dose, in: app, "supplement")
        dose.tap()
        dose.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + "77")
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(dose.waitForNonExistence(timeout: 5), "the sheet closes")
        XCTAssertTrue(row("Brand X").waitForExistence(timeout: 5), "the brand is kept")
        XCTAssertTrue(row("Brand X").label.contains("77"), row("Brand X").label)
    }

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
