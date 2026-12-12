import XCTest

/// US-73 AC17, on the demo record (`--demo-record --demo-sample`, DEBUG only), never a real one: after the
/// Screening jump pill, the first tap on a screening row opens its sheet, and the sheet stays up.
final class JumpPillUITests: XCTestCase {
    @MainActor
    func testTheFirstScreeningRowTappedAfterAJumpOpensItsSheet_US73_AC17() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()

        let pill = app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch
        XCTAssertTrue(pill.waitForExistence(timeout: 20), "the jump pills")
        pill.tap()

        // The scroll has settled: the row is hittable and its frame holds still across two looks.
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
        // Before AC17 the first sheet opened from a row of the list closed itself about a second later.
        RunLoop.current.run(until: .now + 3)
        XCTAssertTrue(sheet.exists, "the sheet is still up")
        keepScreenshot(app.screenshot(), named: "screening-sheet-after-jump")
    }
}
