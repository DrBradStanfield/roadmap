import XCTest

// Never run on a phone holding a real record. These tests write answers into the record.
// Uninstall the test app first. Run only on a fresh install.
final class OnboardingUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    // --ui-testing keeps test sessions out of Clarity.
    @MainActor
    private func launch(textSize: String? = nil, tips: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing"] + (tips ? ["--show-tips"] : [])
        // Pass TEST_RUNNER_UI_TEXT_SIZE=<category> to xcodebuild to set UI_TEXT_SIZE.
        if let textSize = textSize ?? ProcessInfo.processInfo.environment["UI_TEXT_SIZE"] {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", textSize]
        }
        app.launch()
        return app
    }

    private func hasFocus(_ element: XCUIElement) -> Bool {
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: element)
        return XCTWaiter.wait(for: [focused], timeout: 5) == .completed
    }

    /// Retries typing because the iOS keyboard can double-echo keys under load.
    @MainActor
    private func enter(_ text: String, in field: XCUIElement) {
        for _ in 0..<3 {
            field.typeText(text)
            if shows(field, text) { return }
            let typed = (field.value as? String) ?? ""
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count))
        }
        XCTFail("the box never showed \(text)")
    }

    private func shows(_ field: XCUIElement, _ text: String) -> Bool {
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
        return XCTWaiter.wait(for: [shown], timeout: 5) == .completed
    }

    @MainActor
    private func answerUpToHeight(_ app: XCUIApplication, reachable: Bool = false, shots prefix: String = "") throws {
        let start = app.buttons["welcome.start"]
        XCTAssertTrue(start.waitForExistence(timeout: 10), "the welcome screen shows on a fresh install (uninstall the app first)")
        XCTAssertTrue(app.buttons["welcome.existing"].exists, "the existing-user way in is offered (AC2)")
        XCTAssertEqual(app.buttons["welcome.existing"].label, "I already use this", "AC16")
        XCTAssertTrue(app.staticTexts["Health by Dr Brad"].exists, "AC16")
        snap(app, prefix + "1 welcome")
        press(start, "Get started", reachable)

        snap(app, prefix + "2 apple health")
        continueDecliningHealth(app, reachable: reachable)

        let female = app.buttons["onboarding.female"]
        XCTAssertTrue(female.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["onboarding.continue"].exists, "the sex step has no Continue")
        snap(app, prefix + "3 sex")
        press(female, "Female", reachable)

        let next = app.buttons["onboarding.continue"]
        XCTAssertTrue(app.pickerWheels.element(boundBy: 1).waitForExistence(timeout: 5), "Female went straight on to birth")
        XCTAssertFalse(next.isEnabled, "the starting year is not an answer")
        app.pickerWheels.element(boundBy: 1).adjust(toPickerWheelValue: "1980")
        XCTAssertFalse(next.isEnabled, "the month wheel is still blank (US-54 AC15)")
        app.pickerWheels.element(boundBy: 0).adjust(toPickerWheelValue: "January")
        snap(app, prefix + "4 birth")
        XCTAssertTrue(next.isEnabled)
        press(next, "Continue", reachable)
        XCTAssertTrue(app.staticTexts["How tall are you?"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func answerUpToWeight(_ app: XCUIApplication, reachable: Bool = false, shots prefix: String = "") throws {
        try answerUpToHeight(app, reachable: reachable, shots: prefix)
        let next = app.buttons["onboarding.continue"]
        XCTAssertFalse(next.isEnabled, "an empty box is not an answer")
        let feet = app.textFields["onboarding.feet"]
        if feet.exists {
            XCTAssertTrue(hasFocus(feet), "the feet box is focused")
            enter("5", in: feet)
            app.textFields["onboarding.inches"].tap()
            enter("7", in: app.textFields["onboarding.inches"])
        } else {
            let cm = app.textFields["onboarding.height"]
            XCTAssertTrue(hasFocus(cm), "the centimetre box is focused")
            enter("170", in: cm)
        }
        snap(app, prefix + "5 height")
        XCTAssertTrue(next.isEnabled)
        press(next, "Continue", reachable)

        let weight = app.textFields["onboarding.weight"]
        XCTAssertTrue(weight.waitForExistence(timeout: 5))
        XCTAssertTrue(hasFocus(weight), "the weight box is focused")
        XCTAssertFalse(app.buttons["onboarding.skip"].exists, "weight has no Skip")
        XCTAssertFalse(next.isEnabled, "Continue waits for a weight")
        snap(app, prefix + "6 weight")
    }

    @MainActor
    private func answerWeight(_ app: XCUIApplication, reachable: Bool = false) {
        let pounds = app.segmentedControls["onboarding.weightUnits"].buttons["lb"].isSelected
        enter(pounds ? "154" : "70", in: app.textFields["onboarding.weight"])
        press(app.buttons["onboarding.continue"], "Continue", reachable)
    }

    private func press(_ button: XCUIElement, _ what: String, _ reachable: Bool) {
        if reachable { XCTAssertTrue(button.isHittable, "\(what) is reachable") }
        button.tap()
    }

    @MainActor
    private func continueDecliningHealth(_ app: XCUIApplication, reachable: Bool = false) {
        let next = app.buttons["onboarding.allow"]
        XCTAssertTrue(next.waitForExistence(timeout: 5), "the Apple Health page")
        XCTAssertEqual(next.label, "Continue", "the button before Apple's sheet says Continue (5.1.1(iv))")
        XCTAssertFalse(app.buttons["Not now"].exists, "no way past the page without Apple's sheet")
        press(next, "Continue", reachable)
        let sheet = XCUIApplication(bundleIdentifier: "com.apple.HealthPrivacyService")
        // Under load Apple's sheet can take over 40 seconds to appear.
        guard sheet.cells["UIA.Health.AuthSheet.AllCategoryButton"].waitForExistence(timeout: 90) else {
            let alerts = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.allElementsBoundByIndex.map(\.label)
            let seen = sheet.state == .notRunning ? "not running" : sheet.descendants(matching: .any).allElementsBoundByIndex.prefix(12)
                .map { "\($0.elementType.rawValue) \($0.identifier) \($0.label)" }.joined(separator: "; ")
            return XCTFail("Apple's Health sheet never appeared after Continue. Sheet: \(seen). Alerts: \(alerts). Page button there: \(next.exists)")
        }
        if let failure = declineInSheet(sheet, over: app) { XCTFail(failure) }
        app.activate()
        XCTAssertFalse(app.pickerWheels.firstMatch.waitForExistence(timeout: 2),
                       "the sex step is still unanswered: no tap meant for Apple's sheet reached the app")
        XCTAssertTrue(atRest(app.buttons["onboarding.female"], in: app), "the sex step comes to rest on screen")
    }

    @MainActor
    private func declineInSheet(_ sheet: XCUIApplication, over app: XCUIApplication) -> String? {
        // Apple's sheet runs in its own process. Element taps can fail and isHittable can throw.
        // Off screen, Don't Allow can have an infinite frame and report that it doesn't exist.
        let window = sheet.windows.firstMatch
        guard window.exists else { return "Apple's Health sheet had no window to decline in" }
        let closed = { (cause: String) -> String? in window.waitForNonExistence(timeout: 15) ? nil : cause }
        let dontAllow = sheet.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", "UIA.Health.DoNotAllow.Button", "Don’t Allow")).firstMatch
        let onScreen = { (button: XCUIElement, window: XCUIElement) -> CGRect? in
            // Take both snapshots first. Snapshot errors are catchable. A live frame read can fail the test.
            guard let box = try? window.snapshot().frame, let frame = try? button.snapshot().frame, !frame.isEmpty,
                  box.contains(frame) else { return nil }
            // Offset the button by the window's screen origin minus its snapshot origin.
            let screen = window.frame
            return frame.offsetBy(dx: screen.minX - box.minX, dy: screen.minY - box.minY)
        }
        // XCTest reads Apple's OK as an alert of the app. A tap anywhere else while it shows makes XCTest
        // press OK itself, then send that tap to whatever is left on screen: the sex question.
        let ok = app.alerts.buttons["OK"].firstMatch
        // Check the position again. Once the sheet closes, the same tap can answer the sex question.
        let tapDontAllow = { (spot: CGRect) -> Bool in
            guard window.exists, dontAllow.exists, let now = onScreen(dontAllow, window),
                  abs(now.midX - spot.midX) < 1, abs(now.midY - spot.midY) < 1, !ok.exists else { return false }
            sheet.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: spot.midX, dy: spot.midY)).tap()
            return true
        }
        for attempt in 1...2 where !ok.exists && window.exists {
            // A closing sheet can keep its window briefly. A second tap could hit the app underneath.
            if attempt == 2, window.waitForNonExistence(timeout: 3) { break }
            var spot = onScreen(dontAllow, window)
            for _ in 0..<12 where spot == nil && window.exists {
                sheet.swipeUp()
                spot = onScreen(dontAllow, window)
            }
            guard let spot else {
                if attempt == 2 && window.exists {
                    return "Apple's Health sheet has no Don't Allow on screen. Buttons: \(sheet.buttons.allElementsBoundByIndex.map(\.label)). "
                        + "Don't Allow: \(String(describing: try? dontAllow.snapshot().frame)). Window: \(String(describing: try? window.snapshot().frame))"
                }
                continue
            }
            guard tapDontAllow(spot) else { continue }
            _ = ok.waitForExistence(timeout: 30)
        }
        guard ok.exists else { return closed("Apple's Health sheet stayed up after Don't Allow") }
        guard atRest(ok, in: app) else { return closed("Apple's OK showed but never came to rest on screen") }
        ok.tap()
        return closed("Apple's Health sheet stayed up after Don't Allow and OK")
    }

    @MainActor
    func testNewUserReachesThePlan_AC1_AC4_AC7() throws {
        let app = launch()
        try answerUpToWeight(app)
        answerWeight(app)

        XCTAssertTrue(app.buttons["onboarding.continue"].waitForNonExistence(timeout: 20), "the questions close once the weight is saved")
        XCTAssertFalse(app.buttons["onboarding.continue"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.tabBars.buttons["My health"].isSelected)
        XCTAssertFalse(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 2), "--ui-testing hides the tour (US-57 AC10)")
        snap(app, "7 plan")
        app.terminate()
        let again = launch()
        XCTAssertFalse(again.buttons["welcome.start"].waitForExistence(timeout: 3))
        XCTAssertFalse(again.buttons["onboarding.continue"].exists)
    }

    @MainActor
    func testMyHealthHasNoTitleBarAndItsHeadingsScroll_US73_AC1() throws {
        let app = launch()
        try answerUpToWeight(app)
        answerWeight(app)

        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.tabBars.buttons["My health"].isSelected, "onboarding ends on My health")
        let heading = app.staticTexts["Weight & blood sugar"]
        XCTAssertTrue(heading.waitForExistence(timeout: 10), "the first section's heading")
        XCTAssertFalse(app.navigationBars.firstMatch.exists, "no title bar")
        XCTAssertTrue(app.buttons["Settings"].exists, "the person button")
        snap(app, "my health top")

        let top = heading.frame.minY
        app.swipeUp()
        XCTAssertTrue(!heading.isHittable || heading.frame.minY < top - 40, "the heading scrolled away")
        snap(app, "my health scrolled")
    }

    static let tourLines = [
        "Your numbers, grouped by topic. Tap any row for its history and what it means.",
        "Each card comes with the reason and the evidence. Tap a card to read it.",
        "The more data you add, the fuller your record. You can upload lab reports to fill these in for you.",
    ]

    @MainActor
    func testTheTourWalksItsThreeTips_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)

        let snapshot = app.staticTexts[Self.tourLines[0]]
        let foundation = app.staticTexts[Self.tourLines[1]]
        let bloodTests = app.staticTexts[Self.tourLines[2]]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 10), "tip 1 shows on My health after onboarding")
        XCTAssertFalse(foundation.exists, "one tip at a time")
        XCTAssertTrue(app.buttons["Skip tour"].exists, "the tour can be skipped")
        XCTAssertTrue(app.staticTexts["Tip 1 of 3"].exists, "VoiceOver reads the counter in words")
        XCTAssertFalse(app.buttons["Close"].exists, "no x: Next and Skip tour do its work")
        for name in ["Skip tour", "Next"] {
            let frame = app.buttons[name].firstMatch.frame
            XCTAssertGreaterThanOrEqual(frame.width, 44, "\(name) is a 44-point target (AC11, review R1)")
            XCTAssertGreaterThanOrEqual(frame.height, 44, "\(name) is a 44-point target (AC11, review R1)")
        }
        snap(app, "tour 1 snapshot")
        tapNext(app)
        XCTAssertTrue(snapshot.waitForNonExistence(timeout: 5))

        XCTAssertTrue(foundation.waitForExistence(timeout: 10), "tip 2 follows tip 1")
        XCTAssertTrue(app.staticTexts["Tip 2 of 3"].exists)
        snap(app, "tour 2 foundation")
        tapNext(app)

        XCTAssertTrue(bloodTests.waitForExistence(timeout: 10), "tip 3 shows at Blood tests")
        XCTAssertTrue(app.tabBars.buttons["My health"].isSelected, "the whole tour is on My health")
        XCTAssertTrue(app.staticTexts["Tip 3 of 3"].exists)
        XCTAssertEqual(app.buttons["tourUpload"].label, "Upload labs", "tip 3 keeps its lab upload")
        snap(app, "tour 3 blood tests")
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.exists, "the last tip's Next reads Done")
        done.tap()
        XCTAssertTrue(bloodTests.waitForNonExistence(timeout: 5), "Done ends the tour")
        XCTAssertFalse(app.navigationBars["Upload labs"].waitForExistence(timeout: 2), "Done opens nothing")

        app.tabBars.buttons["Chat"].tap()
        app.tabBars.buttons["My health"].tap()
        XCTAssertTrue(scrollTo(app.staticTexts["Blood tests"].firstMatch, in: app), "the header tip 3 anchors to is on screen")
        XCTAssertFalse(bloodTests.waitForExistence(timeout: 3), "tip 3 never shows again")

        for _ in 0..<30 where !app.staticTexts["Weight & blood sugar"].isHittable { app.swipeDown() }
        let weight = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Weight,'")).firstMatch
        XCTAssertTrue(weight.waitForExistence(timeout: 5), "the weight row")
        weight.tap()
        let explainer = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'A healthy weight for your height and sex'")).firstMatch
        for _ in 0..<15 where !explainer.exists { app.swipeUp() }
        XCTAssertTrue(explainer.waitForExistence(timeout: 5), "ideal weight's what-it-is, on the weight page")
        snap(app, "tour tile explainer")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertFalse(snapshot.waitForExistence(timeout: 2), "tip 1 never shows again")
    }

    @MainActor
    func testATapOutsideMovesOnAndTipThreeOpensTheLabUpload_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        let snapshot = app.staticTexts[Self.tourLines[0]]
        let foundation = app.staticTexts[Self.tourLines[1]]
        let bloodTests = app.staticTexts[Self.tourLines[2]]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 10))
        tapOutsideTheTip(app)
        XCTAssertTrue(snapshot.waitForNonExistence(timeout: 5))
        XCTAssertTrue(foundation.waitForExistence(timeout: 10), "a tap outside tip 1 moves on to tip 2")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        XCTAssertTrue(foundation.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.tabBars.buttons["My health"].isSelected, "a tap outside never switches tabs")
        XCTAssertTrue(bloodTests.waitForExistence(timeout: 10), "tip 3 shows, scrolled into view")
        XCTAssertFalse(foundation.exists, "tip 2 does not come back: the tour moved on")
        app.buttons["tourUpload"].tap()
        XCTAssertTrue(app.navigationBars["Upload labs"].waitForExistence(timeout: 5), "the action opens the lab upload")
        snap(app, "tour lab upload")
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Upload labs"].waitForNonExistence(timeout: 5))
        app.tabBars.buttons["Chat"].tap()
        app.tabBars.buttons["My health"].tap()
        XCTAssertTrue(scrollTo(app.staticTexts["Blood tests"].firstMatch, in: app))
        XCTAssertFalse(bloodTests.waitForExistence(timeout: 3), "the upload ended the tour: tip 3 never shows again")
    }

    @MainActor
    func testSkipEndsTheTour_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        let snapshot = app.staticTexts[Self.tourLines[0]]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 10))
        app.buttons["Skip tour"].tap()
        XCTAssertTrue(snapshot.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Weight & blood sugar"].exists, "Weight & diabetes, where tip 2 anchors, is on screen")
        XCTAssertFalse(app.staticTexts[Self.tourLines[1]].waitForExistence(timeout: 3), "no tip 2")
        XCTAssertTrue(scrollTo(app.staticTexts["Blood tests"].firstMatch, in: app), "the Blood tests header is on screen")
        XCTAssertFalse(app.staticTexts[Self.tourLines[2]].waitForExistence(timeout: 3), "no tip 3")
    }

    @MainActor
    func testATapOnTheStatusBarStillLeadsToTipThree_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        let foundation = app.staticTexts[Self.tourLines[1]]
        XCTAssertTrue(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 10))
        tapNext(app)
        XCTAssertTrue(foundation.waitForExistence(timeout: 10), "tip 2 follows tip 1")
        // iOS can scroll the list to the top under the tip on a status bar tap.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.01)).tap()
        XCTAssertTrue(foundation.exists, "the status bar's tap is the status bar's: tip 2 stays")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        XCTAssertTrue(foundation.waitForNonExistence(timeout: 5), "a tap outside, below the bar, closes tip 2")
        XCTAssertTrue(app.staticTexts[Self.tourLines[2]].waitForExistence(timeout: 10), "tip 3 shows")
        XCTAssertTrue(bloodTestsHeadingOnScreen(app), "at the Blood tests heading, on screen")
        XCTAssertTrue(app.tabBars.buttons["My health"].isSelected)
    }

    @MainActor
    func testScrollingAwayWhileTipThreeIsDueStillShowsIt_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 10))
        tapNext(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[1]].waitForExistence(timeout: 10), "tip 2 follows tip 1")
        tapNext(app)
        app.swipeDown(velocity: .fast)
        XCTAssertTrue(app.staticTexts[Self.tourLines[2]].waitForExistence(timeout: 10), "tip 3 shows")
        XCTAssertTrue(bloodTestsHeadingOnScreen(app), "at the Blood tests heading, on screen")
    }

    @MainActor
    func testSkipOnTipTwoEndsTheTour_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 10))
        tapNext(app)
        let foundation = app.staticTexts[Self.tourLines[1]]
        XCTAssertTrue(foundation.waitForExistence(timeout: 10))
        app.buttons["Skip tour"].tap()
        XCTAssertTrue(foundation.waitForNonExistence(timeout: 5))
        XCTAssertTrue(scrollTo(app.staticTexts["Blood tests"].firstMatch, in: app), "the Blood tests header is on screen")
        XCTAssertFalse(app.staticTexts[Self.tourLines[2]].waitForExistence(timeout: 3), "no tip 3")
    }

    @MainActor
    func testTipThreeHasNoSkipAndDoneEndsTheTour_US57() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 10))
        tapNext(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[1]].waitForExistence(timeout: 10))
        tapNext(app)
        let bloodTests = app.staticTexts[Self.tourLines[2]]
        XCTAssertTrue(bloodTests.waitForExistence(timeout: 10), "tip 3 shows")
        XCTAssertFalse(app.buttons["Skip tour"].exists, "nothing is left to skip on the last tip")
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(bloodTests.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.navigationBars["Upload labs"].waitForExistence(timeout: 2), "Done opens nothing")
        XCTAssertTrue(atTheTop(app), "Done on tip 3 leaves the page at its top, the waist row on screen (US-57 AC13)")
        app.tabBars.buttons["Chat"].tap()
        app.tabBars.buttons["My health"].tap()
        XCTAssertTrue(scrollTo(app.staticTexts["Blood tests"].firstMatch, in: app))
        XCTAssertFalse(bloodTests.waitForExistence(timeout: 3), "tip 3 never shows again")
    }

    @MainActor
    func testDoneOnTheLastTipLeavesThePageAtItsTop_US57_AC13() throws {
        let app = launch(tips: true)
        try answerUpToWeight(app)
        answerWeight(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[0]].waitForExistence(timeout: 10), "tip 1 shows")
        tapNext(app)
        XCTAssertTrue(app.staticTexts[Self.tourLines[1]].waitForExistence(timeout: 10), "tip 2 shows")
        tapNext(app)
        let bloodTests = app.staticTexts[Self.tourLines[2]]
        XCTAssertTrue(bloodTests.waitForExistence(timeout: 10), "tip 3 shows")
        XCTAssertFalse(atTheTop(app, timeout: 1), "tip 3 scrolled the page down to Blood tests")
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(bloodTests.waitForNonExistence(timeout: 5), "Done ends the tour")
        snap(app, "tour done")
        XCTAssertTrue(atTheTop(app), "Done leaves the page at its top, the waist row on screen; Blood tests heading on screen: \(bloodTestsHeadingOnScreen(app))")
    }

    @MainActor
    private func atTheTop(_ app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        let waist = app.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] 'Waist'")).firstMatch
        return waist.waitForExistence(timeout: timeout) && atRest(waist, in: app, timeout: timeout)
    }

    @MainActor
    func testATipWorksAtTheLargestTextSize_US57() throws {
        let app = launch(textSize: "UICTContentSizeCategoryAccessibilityXXXL", tips: true)
        try answerUpToWeight(app, reachable: true)
        answerWeight(app, reachable: true)
        let snapshot = app.staticTexts[Self.tourLines[0]]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 10))
        snap(app, "tour 1 snapshot AX5")
        let skip = app.buttons["Skip tour"]
        for _ in 0..<4 where !skip.isHittable { app.popovers.firstMatch.swipeUp() }
        XCTAssertTrue(skip.isHittable, "Skip tour can be reached")
        let next = app.buttons["Next"].firstMatch
        for _ in 0..<4 where !next.isHittable { app.popovers.firstMatch.swipeUp() }
        XCTAssertTrue(next.isHittable, "Next can be reached")
        XCTAssertTrue(app.staticTexts["Tip 1 of 3"].exists, "and the counter is there")
        snap(app, "tour 1 snapshot AX5 controls")
        next.tap()
        XCTAssertTrue(snapshot.waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testTheThirdOwnSaveOffersACloudCopyOnce_US57() throws {
        let app = launch()
        try answerUpToWeight(app)
        answerWeight(app)
        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 10))
        let prompt = app.staticTexts["Back up your record"]
        XCTAssertFalse(prompt.waitForExistence(timeout: 3), "onboarding's answers are not the person's saves")
        openSettings(app)
        // A bare Male query can match an element that takes no tap.
        let sex = app.segmentedControls.containing(.button, identifier: "Male").firstMatch
        XCTAssertTrue(scrollTo(sex, in: app))
        let male = sex.buttons["Male"]
        let female = sex.buttons["Female"]
        pick(male, in: sex)
        pick(female, in: sex)
        XCTAssertFalse(prompt.waitForExistence(timeout: 3), "two saves are not enough")
        pick(male, in: sex)
        XCTAssertFalse(prompt.waitForExistence(timeout: 3), "never over the settings sheet")
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(prompt.waitForExistence(timeout: 8), "the third own save offers the cloud copy once Settings closes")
        snap(app, "cloud prompt")
        app.buttons["backup.notNow"].tap()
        XCTAssertTrue(prompt.waitForNonExistence(timeout: 5))
        openSettings(app)
        pick(female, in: sex)
        app.buttons["Done"].firstMatch.tap()
        app.tabBars.buttons["Chat"].tap()
        XCTAssertFalse(prompt.waitForExistence(timeout: 4), "once only")
    }

    // A segment under the navigation bar can be hittable yet the tap lands on the bar.
    @MainActor
    private func pick(_ segment: XCUIElement, in control: XCUIElement) {
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: control)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 10), .completed, "the switch is enabled again")
        let screen = XCUIApplication().windows.firstMatch.frame
        for _ in 0..<10 where control.frame.minY < screen.height * 0.25 || control.frame.maxY > screen.height * 0.7 {
            let up = control.frame.minY > screen.height * 0.5
            let from = screen.height * (up ? 0.6 : 0.3), to = screen.height * (up ? 0.4 : 0.6)
            let start = XCUIApplication().coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: from / screen.height))
            let end = XCUIApplication().coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: to / screen.height))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        segment.tap()
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isSelected == true"), object: segment)
        XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 5), .completed, "\(segment.label) shows as picked")
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let settings = app.buttons["Settings"].firstMatch
        // A button half under the status bar counts as hittable, but its tap is lost.
        for _ in 0..<12 where !(settings.isHittable && settings.frame.minY > 60) { app.swipeDown() }
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5), "the settings sheet")
    }

    @MainActor
    private func tapOutsideTheTip(_ app: XCUIApplication) {
        let screen = app.windows.firstMatch.frame
        let tip = app.popovers.firstMatch.frame
        // At the largest text size a fixed point can land inside the popover.
        let below = (tip.maxY + screen.maxY - 90) / 2, above = (screen.minY + 70 + tip.minY) / 2
        let y = screen.maxY - 90 - tip.maxY >= 60 ? below : above
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: screen.midX, dy: y)).tap()
    }

    // A popover makes the list behind it unhittable.
    @MainActor
    private func bloodTestsHeadingOnScreen(_ app: XCUIApplication) -> Bool {
        let screen = app.windows.firstMatch.frame
        return app.staticTexts.matching(NSPredicate(format: "label == %@", "Blood tests")).allElementsBoundByIndex.contains {
            $0.frame.minY >= screen.minY + 44 && $0.frame.maxY <= screen.maxY - 80
        }
    }

    /// Down the page and back up: a long swipe can pass the row, and it draws only once Apple Health has answered.
    @MainActor
    private func sweepTo(_ element: XCUIElement, in app: XCUIApplication) -> Bool {
        let reached = { element.exists && element.isHittable }
        for swipe in 0..<48 where !reached() {
            if swipe % 16 < 8 { app.swipeUp(velocity: .slow) } else { app.swipeDown(velocity: .slow) }
        }
        return reached()
    }

    // Taps can miss while iOS slides the app in from the switcher.
    @MainActor
    private func atRest(_ element: XCUIElement, in app: XCUIApplication, timeout: TimeInterval = 30) -> Bool {
        var last = CGRect.null
        let end = Date.now + timeout
        while Date.now < end {
            if element.exists, element.isHittable {
                let frame = element.frame
                if frame == last, app.windows.firstMatch.frame.contains(frame) { return true }
                last = frame
            } else {
                last = .null
            }
            RunLoop.current.run(until: .now + 0.25)
        }
        return false
    }

    @MainActor
    private func tapNext(_ app: XCUIApplication) {
        let next = app.buttons["Next"].firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 5), "the tip has its Next")
        next.tap()
    }

    @MainActor
    func testThePlanFollowsAnEditMadeInSettings_US25_AC6() throws {
        let app = launch()
        try answerUpToWeight(app)
        answerWeight(app)
        let cervical = app.staticTexts["Cervical"]
        XCTAssertTrue(scrollTo(cervical, in: app), "a woman's plan asks about cervical screening")
        openSettings(app)
        let male = app.buttons["Male"].firstMatch
        XCTAssertTrue(male.waitForExistence(timeout: 5))
        male.tap()
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Screening"].waitForExistence(timeout: 10) || app.staticTexts["Weight & blood sugar"].waitForExistence(timeout: 5))
        XCTAssertFalse(cervical.waitForExistence(timeout: 3), "the plan was worked out again for a man")
        snap(app, "8 plan after edit")
    }

    @MainActor
    func testEveryStepWorksAtTheLargestTextSize_AC8() throws {
        let app = launch(textSize: "UICTContentSizeCategoryAccessibilityXXXL")
        let start = app.buttons["welcome.start"]
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        XCTAssertGreaterThan(start.frame.height, 70, "the largest text size is applied")
        try answerUpToWeight(app, reachable: true, shots: "large ")
        answerWeight(app, reachable: true)
        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testTheUnitSwitchesAreForEntryOnly_AC6() throws {
        let app = launch()
        try answerUpToHeight(app)
        let heightUnits = app.segmentedControls["onboarding.heightUnits"]
        let metricRecord = heightUnits.buttons["cm"].isSelected
        if metricRecord {
            app.textFields["onboarding.height"].typeText("170")
            heightUnits.buttons["ft in"].tap()
            XCTAssertTrue(shows(app.textFields["onboarding.feet"], "5"), "170 cm is 5 ft")
            XCTAssertTrue(shows(app.textFields["onboarding.inches"], "7"), "and 7 in")
        } else {
            app.textFields["onboarding.feet"].typeText("5")
            app.textFields["onboarding.inches"].tap()
            app.textFields["onboarding.inches"].typeText("7")
            heightUnits.buttons["cm"].tap()
            XCTAssertTrue(shows(app.textFields["onboarding.height"], "170"), "5 ft 7 in is 170 cm")
        }
        snap(app, "height switched")
        app.buttons["onboarding.continue"].tap()

        let weight = app.textFields["onboarding.weight"]
        XCTAssertTrue(weight.waitForExistence(timeout: 5))
        let weightUnits = app.segmentedControls["onboarding.weightUnits"]
        XCTAssertTrue(weightUnits.buttons[metricRecord ? "kg" : "lb"].isSelected, "the height's switch left the record's units alone")
        weightUnits.buttons[metricRecord ? "lb" : "kg"].tap()
        // 154 lb is about 69.9 kg. 70 kg is about 154 lb.
        weight.typeText(metricRecord ? "154" : "70")
        app.buttons["onboarding.continue"].tap()
        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 10))

        // The weight row reads as one combined label.
        let saved = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", metricRecord ? "69.9" : "154")).firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 10), "the weight is saved as the right weight, in the record's units")
        openSettings(app)
        let us = app.buttons["US"]
        var tries = 0
        while !us.isHittable && tries < 15 { app.swipeUp(); tries += 1 }
        XCTAssertEqual(us.isSelected, !metricRecord, "the record's units are unchanged")
        snap(app, "units unchanged")
    }

    // Apple's Health sheet draws only the rows on screen.
    @MainActor private func readSwitches(_ sheet: XCUIApplication) -> [String] {
        var seen = Set<String>()
        for _ in 0..<6 {
            let before = seen.count
            seen.formUnion(sheet.switches.allElementsBoundByIndex.map { $0.identifier }.filter { $0.hasPrefix("UIA.Health.Read.") })
            if seen.count == before, before > 0 { break }
            sheet.swipeUp()
        }
        return seen.map { $0.replacingOccurrences(of: "UIA.Health.Read.", with: "").replacingOccurrences(of: ".SwitchCell.Switch", with: "") }.sorted()
    }

    private let everything = ["BloodPressure", "CardioFitness", "DateofBirth", "Height", "RestingHeartRate", "Sex", "Sleep", "Steps", "WaistCircumference", "Weight"]

    @MainActor
    func testContinueShowsOneSheetAskingForEverything_AC3_US56_AC4() throws {
        let app = launch()
        let start = app.buttons["welcome.start"]
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        start.tap()
        let allow = app.buttons["onboarding.allow"]
        XCTAssertTrue(allow.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Next, Apple asks which data to share.")).firstMatch.exists,
                      "the hint above the button says what Apple's sheet asks (Brad 2026-10-25)")
        XCTAssertTrue(app.staticTexts["It also shows your resting heart rate, sleep, VO2 max and steps here, never in your record."].exists,
                      "the page names US-56's five too (adversary R5)")
        XCTAssertEqual(allow.label, "Continue", "the button before Apple's sheet says Continue (5.1.1(iv))")
        XCTAssertFalse(app.buttons["Not now"].exists, "no way past the page without Apple's sheet")
        snap(app, "health hint")
        allow.tap()
        let sheet = XCUIApplication(bundleIdentifier: "com.apple.HealthPrivacyService")
        XCTAssertTrue(sheet.cells["UIA.Health.AuthSheet.AllCategoryButton"].waitForExistence(timeout: 90), "Apple's Health sheet appears")
        snap(app, "health sheet")
        XCTAssertEqual(readSwitches(sheet), everything, "one sheet: the record's types and the five live ones")
    }

    @MainActor
    func testUnconnectedMyDataConnectAsksForEverythingInOneSheet_US56_AC4_AC5() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 60))
        XCTAssertFalse(app.buttons["Turn On"].exists, "no Turn On row while not connected")
        openSettings(app)
        let connect = app.buttons["Connect Apple Health"]
        XCTAssertTrue(scrollTo(connect, in: app), "Settings' Apple Health row")
        XCTAssertFalse(app.buttons["Show from Apple Health"].exists, "no access card")
        snap(app, "us56 my data connect")
        connect.tap()
        let sheet = XCUIApplication(bundleIdentifier: "com.apple.HealthPrivacyService")
        XCTAssertTrue(sheet.cells["UIA.Health.AuthSheet.AllCategoryButton"].waitForExistence(timeout: 90), "Apple's Health sheet appears")
        snap(app, "us56 health sheet")
        XCTAssertEqual(readSwitches(sheet), everything, "the same single request")
    }

    @MainActor
    func testAfterDontAllowTheRowSaysOpenSettings_US56_AC5c() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-welcomed", "YES", "-onboarded", "YES"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["My health"].waitForExistence(timeout: 60))
        openSettings(app)
        let connect = app.buttons["Connect Apple Health"]
        XCTAssertTrue(scrollTo(connect, in: app), "Settings' Apple Health row")
        let sheet = XCUIApplication(bundleIdentifier: "com.apple.HealthPrivacyService")
        let all = sheet.cells["UIA.Health.AuthSheet.AllCategoryButton"]
        // Under load a tap during the last frames of scrolling can be lost.
        for _ in 0..<3 where !all.exists {
            connect.tap()
            _ = all.waitForExistence(timeout: 90)
        }
        XCTAssertTrue(all.exists, "Apple's Health sheet appears")
        XCTAssertNil(declineInSheet(sheet, over: app), "Apple's sheet closes after Don't Allow")
        app.activate()
        let bar = app.navigationBars["Settings"]
        let done = bar.buttons["Done"]
        XCTAssertTrue(atRest(done, in: app), "Done comes to rest on screen")
        done.tap()
        XCTAssertTrue(bar.waitForNonExistence(timeout: 10), "the settings sheet closes")

        XCTAssertFalse(app.buttons["Reconnect"].exists, "never Reconnect")
        // iOS 18 moved Health under Settings > Apps.
        let apps = (Int(UIDevice.current.systemVersion.split(separator: ".").first ?? "") ?? 0) >= 18 ? "Apps › " : ""
        let heading = NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "Connect Apple Health",
                                  "See your resting heart rate, VO2 max and steps here, from Apple Health.")
        XCTAssertTrue(sweepTo(app.descendants(matching: .any).matching(heading).firstMatch, in: app), "the card's title and line")
        let footer = "The Apple Health settings for this app are in Settings › \(apps)Health › Data Access & Devices › Dr Brad."
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", footer)).firstMatch.exists,
                      "where Apple Health's settings are, under the card's button")
        // Sleep and Fitness each show the card.
        let open = app.buttons["Open Settings"].firstMatch
        XCTAssertTrue(sweepTo(open, in: app), "the row says Open Settings and can be tapped")
        snap(app, "us56 open settings row")
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        // Settings can take over a minute to launch under load, and a tap can be lost.
        for _ in 0..<3 where settings.state != .runningForeground {
            if open.exists, open.isHittable { open.tap() }
            _ = settings.wait(for: .runningForeground, timeout: 90)
        }
        XCTAssertEqual(settings.state, .runningForeground, "Settings opens")
    }

    @MainActor
    func testDeletingAllMyDataStartsTheQuestionsAgain_AC7() throws {
        let app = launch()
        try answerUpToWeight(app)
        answerWeight(app)
        openSettings(app)
        let delete = app.buttons["Delete all my data"]
        let usButton = app.buttons["US"]
        var tries = 0
        while !usButton.isHittable && tries < 15 { app.swipeUp(); tries += 1 }
        XCTAssertTrue(usButton.isHittable, "the Units control is reachable")
        let us = !usButton.isSelected
        app.buttons[us ? "US" : "Metric"].tap()
        while !delete.isHittable { app.swipeUp() }
        delete.tap()
        app.buttons["Delete everything"].firstMatch.tap()
        XCTAssertTrue(app.alerts.buttons["Delete everything"].waitForExistence(timeout: 5))
        app.alerts.buttons["Delete everything"].tap()
        XCTAssertTrue(app.alerts.buttons["OK"].waitForExistence(timeout: 10))
        app.alerts.buttons["OK"].tap()

        XCTAssertTrue(app.buttons["onboarding.female"].waitForExistence(timeout: 10), "the questions again, from sex")
        XCTAssertFalse(app.buttons["welcome.start"].exists, "not the welcome screen")
        let back = app.buttons["onboarding.back"]
        XCTAssertFalse(back.exists, "no Back to the Apple Health page (US-72 AC10a)")
        snap(app, "after delete")

        app.buttons["onboarding.female"].tap()
        XCTAssertTrue(app.pickerWheels.element(boundBy: 1).waitForExistence(timeout: 5))
        app.pickerWheels.element(boundBy: 1).adjust(toPickerWheelValue: "1980")
        app.pickerWheels.element(boundBy: 0).adjust(toPickerWheelValue: "January")
        app.buttons["onboarding.continue"].tap()
        XCTAssertTrue(app.staticTexts["How tall are you?"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["onboarding.feet"].exists, us, us ? "US units kept" : "metric kept")
        enter(us ? "5" : "170", in: app.textFields[us ? "onboarding.feet" : "onboarding.height"])
        app.buttons["onboarding.continue"].tap()
        XCTAssertTrue(app.textFields["onboarding.weight"].waitForExistence(timeout: 5))

        app.terminate()
        let again = launch()
        XCTAssertTrue(again.textFields["onboarding.weight"].waitForExistence(timeout: 10), "a relaunch resumes at weight")
        for page in ["How tall are you?", "When were you born?", "What is your sex?"] {
            again.buttons["onboarding.back"].tap()
            XCTAssertTrue(again.staticTexts[page].waitForExistence(timeout: 5), "Back shows \(page)")
        }
        XCTAssertTrue(again.buttons["onboarding.back"].waitForNonExistence(timeout: 5), "no Back to the Apple Health page")
        again.buttons["onboarding.female"].tap()
        for page in ["When were you born?", "How tall are you?"] {
            XCTAssertTrue(again.staticTexts[page].waitForExistence(timeout: 5), "an answered question still shows: \(page)")
            again.buttons["onboarding.continue"].tap()
        }
        XCTAssertTrue(again.textFields["onboarding.weight"].waitForExistence(timeout: 5))
        answerWeight(again)
        openSettings(again)
        XCTAssertTrue(scrollTo(again.buttons["Connect Apple Health"], in: again), "Apple Health waits for Connect in Settings")
    }

    @MainActor
    func testQuittingAtWeightResumesThere_AC7() throws {
        let app = launch()
        try answerUpToWeight(app)
        app.terminate()
        let again = launch()
        XCTAssertTrue(again.textFields["onboarding.weight"].waitForExistence(timeout: 10), "the weight question again")
        XCTAssertFalse(again.buttons["onboarding.continue"].isEnabled, "still required: nothing typed")
        XCTAssertFalse(again.buttons["welcome.start"].exists)
    }
}
