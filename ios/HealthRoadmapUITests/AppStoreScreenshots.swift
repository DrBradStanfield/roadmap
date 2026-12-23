import XCTest

final class AppStoreScreenshots: XCTestCase {
    @MainActor
    func testTakeTheAppStoreScreenshots() throws {
        guard ProcessInfo.processInfo.environment["APP_STORE_SHOTS"] == "1" else {
            throw XCTSkip("Run by ios/scripts/app-store-shots.sh, which seeds the sample record.")
        }
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing"]
        // The script's listener holds the upload open so the reading screen stays visible.
        // Never use a dev server on 3000.
        app.launchEnvironment["HEALTH_ROADMAP_SERVER"] = "http://127.0.0.1:3101"
        app.launch()

        let tabs = app.tabBars
        XCTAssertTrue(tabs.buttons["My health"].waitForExistence(timeout: 15), "the seeded record opens on the tabs, not onboarding")

        let weightTopic = app.staticTexts["Weight & blood sugar"]
        XCTAssertTrue(weightTopic.waitForExistence(timeout: 10), "the Weight & diabetes heading")
        sleep(2)
        shoot(app, "1 my health")
        let steps = app.buttons.matching(identifier: "plan.suggestion")
        crop("1", top: weightTopic.frame.minY - 12, bottom: steps.firstMatch.frame.maxY + 8)

        func row(_ name: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }
        row("Weight, ").tap()
        XCTAssertTrue(app.navigationBars["Weight"].waitForExistence(timeout: 5), "the Weight page")
        let showAll = app.buttons["Show All Data"]
        XCTAssertTrue(showAll.waitForExistence(timeout: 5), "the Weight page's chart")
        sleep(1)
        shoot(app, "4 weight history")
        crop("4", top: app.navigationBars["Weight"].frame.maxY + 4, bottom: showAll.frame.minY - 30)
        app.navigationBars["Weight"].buttons.firstMatch.tap()
        XCTAssertTrue(weightTopic.waitForExistence(timeout: 5), "back on My health")

        let card = app.buttons.matching(NSPredicate(format: "identifier == 'plan.suggestion' AND label BEGINSWITH 'Daily protein'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5), "the protein step")
        scrollUntil(app, card, isAbove: 0.25)
        card.tap()
        let why = app.staticTexts["Why this suggestion?"].firstMatch
        XCTAssertTrue(why.waitForExistence(timeout: 5), "the opened step's reason")
        scrollUntil(app, why, isAbove: 0.36)
        shoot(app, "3 card opened")
        let next = steps.allElementsBoundByIndex.map(\.frame.minY).filter { $0 > why.frame.maxY }.min() ?? .infinity
        crop("3", top: why.frame.minY - 14, bottom: min(next - 18, app.tabBars.firstMatch.frame.minY - 8))
        card.tap()

        for _ in 0..<6 { app.swipeDown() }
        app.buttons["Sync"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Sync"].waitForExistence(timeout: 5), "the Sync screen")
        shoot(app, "6 sync")
        app.navigationBars["Sync"].buttons["Done"].tap()

        // The simulator cannot reach the chat server. Only its tab bar goes on the iPhone capture.
        tabs.buttons["Chat"].tap()
        let agreeChat = app.buttons["Agree and continue"]
        if agreeChat.waitForExistence(timeout: 5) { agreeChat.tap() }
        sleep(2)
        shoot(app, "5 chat tab bar")
        tabs.buttons["My health"].tap()
        XCTAssertTrue(weightTopic.waitForExistence(timeout: 5), "back on My health")

        app.buttons["Upload labs"].firstMatch.tap()
        let photos = app.buttons["labSource.photos"]
        XCTAssertTrue(photos.waitForExistence(timeout: 5), "Photos is offered")
        photos.tap()
        // Apple's picker runs in its own process. The script's photo must be the last added, first in the grid.
        XCTAssertTrue(app.buttons["Collections"].waitForExistence(timeout: 15) || app.staticTexts["Collections"].exists, "the photo picker")
        sleep(2)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.16, dy: 0.43)).tap()
        let agree = app.buttons["Agree and continue"]
        if agree.waitForExistence(timeout: 10) { agree.tap() }
        XCTAssertTrue(app.buttons["upload.stop"].waitForExistence(timeout: 15), "the reading screen")
        sleep(5)
        shoot(app, "2 lab reading")

        let json = try JSONSerialization.data(withJSONObject: crops, options: [.sortedKeys])
        let attachment = XCTAttachment(data: json, uniformTypeIdentifier: "public.json")
        attachment.name = "crops"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Call-out crops by slot, in the capture's pixels: x, y, width, height.
    private var crops: [String: [Double]] = [:]

    /// `top` and `bottom` are in points. Cards sit 16 points from each edge.
    @MainActor
    private func crop(_ slot: String, top: CGFloat, bottom: CGFloat) {
        let scale = Double(XCUIScreen.main.screenshot().image.scale), width = Double(XCUIApplication().frame.width)
        crops[slot] = [16 * scale, Double(top) * scale, (width - 32) * scale, Double(bottom - top) * scale]
    }

    /// `fraction` is the target for the element's top as a fraction of screen height.
    /// iOS moves content less than the finger. The next drag adds back the measured touch slop.
    @MainActor
    private func scrollUntil(_ app: XCUIApplication, _ element: XCUIElement, isAbove fraction: Double) {
        let target = app.frame.height * fraction
        var slop: CGFloat = 0
        for _ in 0..<8 {
            sleep(1)
            let before = element.frame.minY
            let gap = before - target
            if abs(gap) < 8 { return }
            let want = max(min(gap, app.frame.height * 0.35), -app.frame.height * 0.35)
            let request = 0.85 * want + (want > 0 ? slop : -slop)
            let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            middle.withOffset(CGVector(dx: 0, dy: request / 2))
                .press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -request / 2)),
                       withVelocity: XCUIGestureVelocity(300), thenHoldForDuration: 0.5)
            sleep(1)
            let moved = before - element.frame.minY
            slop = min(max(abs(request) - abs(moved), 0), 40)
        }
    }

    @MainActor
    private func shoot(_ app: XCUIApplication, _ name: String) {
        sleep(1)
        keepScreenshot(XCUIScreen.main.screenshot(), named: name)
    }
}
