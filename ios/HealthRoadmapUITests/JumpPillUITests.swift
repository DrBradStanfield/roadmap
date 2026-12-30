import XCTest

final class JumpPillUITests: XCTestCase {
    @MainActor
    func testTheFirstScreeningRowTappedAfterAJumpOpensItsSheet_US73_AC17() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        // Use the DEBUG demo record only. Never capture a real record in the screenshot.
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()

        let pill = app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch
        XCTAssertTrue(pill.waitForExistence(timeout: 20), "the jump pills")
        pill.tap()

        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH[c] %@", "Colorectal")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the Colorectal row")
        var last = CGRect.null
        for _ in 0..<20 {
            if row.isHittable, row.frame == last { break }
            last = row.isHittable ? row.frame : .null
            RunLoop.current.run(until: .now + 0.25)
        }
        XCTAssertTrue(row.isHittable, "the row at rest")
        row.tap()

        let sheet = app.navigationBars["Colorectal"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "the screening's sheet opens")
        RunLoop.current.run(until: .now + 3)
        XCTAssertTrue(sheet.exists, "the sheet is still up")
        keepScreenshot(app.screenshot(), named: "screening-sheet-after-jump")
    }

    @MainActor
    func testTheDueLineBringsItsScreeningRowIntoView_US73_AC30() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()

        let line = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", " screening is due")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 20), "the due line")
        keepScreenshot(app.screenshot(), named: "due-line")
        let name = try XCTUnwrap(line.label.components(separatedBy: " ").first)
        line.tap()

        let row = app.buttons.containing(NSPredicate(format: "label BEGINSWITH[c] %@ AND NOT label CONTAINS %@", name, "is due")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the \(name) row")
        for _ in 0..<20 where !row.isHittable { RunLoop.current.run(until: .now + 0.25) }
        XCTAssertTrue(row.isHittable, "the \(name) row is on screen")
        keepScreenshot(app.screenshot(), named: "due-line-row")
    }
}
