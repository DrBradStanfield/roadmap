import XCTest

/// What the App Store screenshots and the App Store video both do. Their scripts seed the fictional record.
class AppStoreTestCase: XCTestCase {
    private(set) var app: XCUIApplication!

    override func setUp() { continueAfterFailure = false }

    @MainActor
    func openMyHealth(if variable: String) throws {
        guard ProcessInfo.processInfo.environment[variable] == "1" else { throw XCTSkip("Run by its script in ios/scripts, which seeds the record.") }
        app = XCUIApplication()
        app.launchArguments = ["--ui-testing"]
        // app-store-sim.sh's canned answer. Never a dev server on 3000: its read is paid.
        app.launchEnvironment["HEALTH_ROADMAP_SERVER"] = "http://127.0.0.1:3101"
        app.launch()
        XCTAssertTrue(app.staticTexts["Weight & blood sugar"].waitForExistence(timeout: 20), "the seeded record opens on My health")
        sleep(2)
    }

    @MainActor var bloodPressure: XCUIElement { heading("Blood pressure") }
    @MainActor var cholesterol: XCUIElement { heading("Cholesterol") }
    @MainActor var weeklyCardio: XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier == 'plan.suggestion' AND label BEGINSWITH 'Weekly cardio'")).firstMatch
    }

    @MainActor
    private func heading(_ words: String) -> XCUIElement { app.staticTexts.matching(NSPredicate(format: "label == %@", words)).firstMatch }

    @MainActor
    func openWeight() {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Weight, '")).firstMatch.tap()
        XCTAssertTrue(app.buttons["Show All Data"].waitForExistence(timeout: 10), "the Weight page's chart")
    }

    @MainActor
    func pickReport() {
        let photos = app.buttons["labSource.photos"]
        XCTAssertTrue(photos.waitForExistence(timeout: 5), "Photos is offered")
        photos.tap()
        // The picker runs outside the app. The note above the grid has a small icon.
        XCTAssertTrue(app.scrollViews.images.firstMatch.waitForExistence(timeout: 15), "the photo picker")
        sleep(2)
        let pictures = app.scrollViews.images.allElementsBoundByIndex.filter { $0.isHittable && $0.frame.width > 80 }
        let newest = pictures.min { ($0.frame.minY, $0.frame.minX) < ($1.frame.minY, $1.frame.minX) }
        XCTAssertNotNil(newest, "the report's picture")
        newest?.tap()
        let add = app.buttons["Add"]
        if add.waitForExistence(timeout: 2) { add.tap() }
        let agree = app.buttons["Agree and continue"]
        if agree.waitForExistence(timeout: 5) { agree.tap() }
    }

    @MainActor
    func showValues() -> XCUIElement {
        let showAll = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Show all'")).firstMatch
        XCTAssertTrue(showAll.waitForExistence(timeout: 30), "the review's values")
        return showAll
    }

    /// Drags slowly from the page's margin, where a press opens nothing.
    @MainActor
    func drag(by distance: CGFloat, velocity: CGFloat = 300) {
        let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 7, dy: app.frame.height / 2 + distance / 2))
        start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -distance)),
                    withVelocity: XCUIGestureVelocity(velocity), thenHoldForDuration: 0.4)
    }

    /// Brings `element`'s top to `y` points. A drag moves the page less than the finger: the next one adds the lost part back.
    @MainActor
    func scroll(_ element: XCUIElement, to y: CGFloat) {
        var lost: CGFloat = 10, seen = false
        for _ in 0..<30 {
            // The list drops a row that has left the screen.
            guard element.exists else { drag(by: seen ? -160 : 320); continue }
            seen = true
            let before = element.frame.minY, gap = before - y
            if abs(gap) < 2.5 { return }
            let want = max(min(gap, 300), -300)
            drag(by: want + (want > 0 ? lost : -lost))
            sleep(1)
            if element.exists { lost = min(max(lost + abs(want) - abs(before - element.frame.minY), 0), 30) }
        }
        XCTFail("\(element) never reached \(y)")
    }
}
