import XCTest

final class MedicineReviewUITests: HealthRecordsTestCase {
    @MainActor
    private func connectAppleHealth() -> XCUIApplication {
        let app = launch("--demo-health-records")
        app.buttons["Settings"].firstMatch.tap()
        let settings = app.navigationBars["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        let connect = app.buttons["Connect Apple Health"]
        let ready = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Up to date, checked'")).firstMatch
        for _ in 0..<10 where !(connect.exists && connect.isHittable) && !ready.exists { app.swipeUp() }
        if connect.exists && connect.isHittable { connect.tap() }
        XCTAssertTrue(ready.waitForExistence(timeout: 15))
        settings.buttons["Done"].tap()
        XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
        return app
    }

    @MainActor
    private func card(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)["providerMedicines.card"].firstMatch
    }

    @MainActor
    private func medicineRow(_ app: XCUIApplication, count: Int) -> XCUIElement {
        let title = count == 1 ? "1 medicine to review" : "\(count) medicines to review"
        let row = card(app).buttons["providerMedicines.reviewRow"]
        XCTAssertTrue(scrollTo(row, in: app))
        // XCUITest calls a row hittable while the floating tab bar covers its middle.
        if row.frame.maxY > app.tabBars.firstMatch.frame.minY {
            let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            middle.press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -200)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertEqual(row.label, title)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", title)).count, 1)
        XCTAssertGreaterThanOrEqual(row.frame.height, 43.9)
        XCTAssertGreaterThan(row.frame.width, app.frame.width * 0.7)
        return row
    }

    @MainActor
    private func openReview(_ app: XCUIApplication, count: Int = 3) {
        let row = medicineRow(app, count: count)
        if count == 3 {
            let list = card(app)
            for heading in ["From Health Records", "Current", "Past"] {
                XCTAssertTrue(list.staticTexts[heading].exists, heading)
            }
        }
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.navigationBars["Review medicines"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func save(_ app: XCUIApplication) {
        let sheet = app.navigationBars["Review medicines"]
        let button = sheet.buttons["medicineReview.save"]
        XCTAssertEqual(button.label, "Save")
        button.tap()
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))
    }

    @MainActor
    private func statin(_ app: XCUIApplication, _ choice: String) -> XCUIElement {
        app.buttons["Statin, Rosuvastatin 10 mg tablet, " + choice]
    }

    @MainActor
    private func checkPlan(_ app: XCUIApplication, _ label: String) {
        let answer = app.buttons[label].firstMatch
        for _ in 0..<20 where !(answer.exists && answer.isHittable) { app.swipeDown() }
        XCTAssertTrue(answer.isHittable, label)
        XCTAssertEqual(answer.label, label)
    }

    @MainActor
    func testImportMedicinesFromSettingsShowsCard_US78_AC17() {
        let app = launch("--demo-health-records")
        app.buttons["Settings"].firstMatch.tap()
        let settings = app.navigationBars["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        let row = app.buttons["settings.healthRecords"]
        XCTAssertTrue(scrollTo(row, in: app))
        row.tap()
        let button = app.buttons["healthRecords.button"]
        XCTAssertTrue(scrollTo(button, in: app))
        XCTAssertEqual(button.label, "Import from Health Records")
        XCTAssertGreaterThanOrEqual(button.frame.height, 43.9)
        button.tap()
        let outcome = app.staticTexts["healthRecords.medicineOutcome"]
        XCTAssertTrue(outcome.waitForExistence(timeout: 15))
        XCTAssertEqual(outcome.label, "Imported 4 medicines.")
        let labs = app.staticTexts["healthRecords.outcome"]
        XCTAssertTrue(labs.waitForExistence(timeout: 15))
        XCTAssertEqual(labs.label, "Imported 3 lab results.")
        XCTAssertFalse(button.exists)
        let done = app.buttons["healthRecords.done"]
        XCTAssertTrue(scrollTo(done, in: app))
        XCTAssertEqual(done.label, "Done")
        XCTAssertLessThan(labs.frame.maxY, outcome.frame.minY)
        XCTAssertLessThan(outcome.frame.maxY, done.frame.minY)
        done.tap()
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.buttons["Done"].tap()
        XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
        XCTAssertTrue(scrollTo(card(app).staticTexts["From Health Records"], in: app))
    }

    @MainActor
    func testProviderCardAndWholeReviewRow_US78_AC6_AC7_AC9() {
        let app = connectAppleHealth()
        openReview(app)
        XCTAssertTrue(app.staticTexts["Rosuvastatin 10 mg tablet"].exists)
        XCTAssertTrue(app.staticTexts["One daily"].exists)
        snap(app, "review-medicines")
    }

    @MainActor
    func testStatinRequiresDoseAndUpdatesPlan_US78_AC11_AC12() {
        let app = connectAppleHealth()
        openReview(app)
        let take = statin(app, "I take this")
        let decline = statin(app, "I don't take this")
        let dose = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Your dose")).firstMatch
        let replacement = app.staticTexts["Saving will replace this answer."]
        XCTAssertTrue(scrollTo(take, in: app))
        XCTAssertTrue(decline.exists)
        XCTAssertFalse(take.isSelected)
        XCTAssertFalse(decline.isSelected)
        XCTAssertFalse(dose.exists)
        XCTAssertFalse(statin(app, "10 mg").exists)
        XCTAssertFalse(replacement.exists)
        take.tap()
        XCTAssertTrue(dose.waitForExistence(timeout: 5))
        XCTAssertTrue(dose.label.contains("Strength from your record: confirm your dose"))
        XCTAssertTrue(replacement.exists)
        for value in ["5 mg", "10 mg", "20 mg", "40 mg", "Not sure"] {
            let option = statin(app, value)
            XCTAssertTrue(option.exists, value)
            XCTAssertFalse(option.isSelected, value)
        }
        let sheet = app.navigationBars["Review medicines"]
        sheet.buttons["medicineReview.save"].tap()
        let message = app.staticTexts["Choose your dose for Rosuvastatin or say you are not sure."]
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertTrue(sheet.exists)
        snap(app, "statin-dose-required")
        let choice = statin(app, "10 mg")
        XCTAssertTrue(scrollTo(choice, in: app))
        choice.tap()
        XCTAssertTrue(choice.isSelected)
        save(app)
        XCTAssertTrue(medicineRow(app, count: 2).exists)
        checkPlan(app, "Statin, Rosuvastatin 10 mg")
    }

    @MainActor
    private func saveStopAnswer(_ label: String, expected: String) {
        let app = connectAppleHealth()
        openReview(app)
        let question = app.staticTexts["Do you still take this medicine?"]
        XCTAssertTrue(scrollTo(question, in: app))
        let prefix = "Ezetimibe, Ezetimibe, "
        let options = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix))
        XCTAssertEqual(options.count, 2)
        for title in ["Yes, still taking", "No, I stopped"] {
            let option = app.buttons[prefix + title]
            XCTAssertTrue(option.exists)
            XCTAssertFalse(option.isSelected)
        }
        let answer = app.buttons[prefix + label]
        XCTAssertTrue(scrollTo(answer, in: app))
        answer.tap()
        XCTAssertTrue(answer.isSelected)
        XCTAssertFalse(app.staticTexts["Saving will replace this answer."].exists)
        snap(app, "ezetimibe-" + expected)
        save(app)
        XCTAssertTrue(medicineRow(app, count: 2).exists)
        checkPlan(app, "Ezetimibe, " + expected)
    }

    @MainActor
    func testYesLeavesEzetimibeUnchanged_US78_AC13() {
        saveStopAnswer("Yes, still taking", expected: "10 mg")
    }

    @MainActor
    func testNoStopsEzetimibe_US78_AC13() {
        saveStopAnswer("No, I stopped", expected: "Not taking")
    }

    @MainActor
    func testDismissLastOfferKeepsListAndGLP1Answer_US78_AC9_AC12_AC14() {
        let app = connectAppleHealth()
        let glp1 = app.buttons["GLP-1, Semaglutide injection 0.5 mg"].firstMatch
        XCTAssertTrue(scrollTo(glp1, in: app))
        let original = glp1.label

        openReview(app)
        let take = statin(app, "I take this")
        XCTAssertTrue(scrollTo(take, in: app))
        take.tap()
        let unsure = statin(app, "Not sure")
        XCTAssertTrue(scrollTo(unsure, in: app))
        unsure.tap()
        XCTAssertTrue(unsure.isSelected)
        let decline = statin(app, "I don't take this")
        XCTAssertTrue(scrollTo(decline, in: app))
        decline.tap()
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Your dose")).firstMatch.exists)
        XCTAssertFalse(statin(app, "Not sure").exists)
        XCTAssertFalse(app.staticTexts["Saving will replace this answer."].exists)
        let keep = app.buttons["Ezetimibe, Ezetimibe, Yes, still taking"]
        XCTAssertTrue(scrollTo(keep, in: app))
        keep.tap()
        save(app)
        openReview(app, count: 1)
        app.buttons["GLP-1, Tirzepatide injection pen, I don't take this"].tap()
        save(app)

        let list = card(app)
        XCTAssertTrue(list.staticTexts["From Health Records"].waitForExistence(timeout: 5))
        XCTAssertTrue(list.staticTexts["Current"].exists)
        XCTAssertTrue(list.staticTexts["Past"].exists)
        XCTAssertFalse(app.buttons["providerMedicines.reviewRow"].exists)
        XCTAssertFalse(list.buttons.matching(NSPredicate(format: "label ENDSWITH 'to review'")).firstMatch.exists)
        snap(app, "provider-medicines-reviewed")
        checkPlan(app, "Statin, Atorvastatin 20 mg")
        checkPlan(app, original)
    }

    @MainActor
    func testWithoutHealthRecordsNoProviderCard_US78_AC7() {
        let app = launch()
        // The provider list belongs between cholesterol medications and Screening.
        XCTAssertTrue(scrollTo(app.buttons["Ezetimibe, 10 mg"].firstMatch, in: app))
        let screening = app.buttons.containing(NSPredicate(format: "label BEGINSWITH[c] %@", "Colorectal")).firstMatch
        for _ in 0..<10 where !(screening.exists && screening.isHittable) {
            XCTAssertFalse(card(app).exists)
            XCTAssertFalse(app.staticTexts["From Health Records"].exists)
            app.swipeUp()
        }
        XCTAssertTrue(screening.isHittable)
        XCTAssertFalse(card(app).exists)
        XCTAssertFalse(app.staticTexts["From Health Records"].exists)
        snap(app, "without-provider-medicines")
    }
}
