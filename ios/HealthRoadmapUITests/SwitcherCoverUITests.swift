import XCTest

/// US-25 AC88, on the demo record only. The pictures are kept.
final class SwitcherCoverUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--demo-sample", "--ui-testing"]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == %@", "Screening")).firstMatch.waitForExistence(timeout: 20), "My health is up")
        return app
    }

    /// The colours in the middle of the screen, in coarse steps. A plain cover is one or two.
    @MainActor
    private func colours(_ name: String, top: Bool = false) throws -> Int {
        let shot = XCUIScreen.main.screenshot()
        keepScreenshot(shot, named: name)
        let image = try XCTUnwrap(shot.image.cgImage)
        let middle = try XCTUnwrap(image.cropping(to: CGRect(x: image.width * 3 / 10, y: image.height * (top ? 1 : 3) / 10, width: image.width * 4 / 10, height: image.height * (top ? 2 : 3) / 10)))
        let side = 60
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .none
        context.draw(middle, in: CGRect(x: 0, y: 0, width: side, height: side))
        return Set(stride(from: 0, to: pixels.count, by: 4).map { [pixels[$0] / 16, pixels[$0 + 1] / 16, pixels[$0 + 2] / 16] }).count
    }

    @MainActor
    private func openSwitcher(_ app: XCUIApplication) {
        let foot = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.999))
        foot.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55)), withVelocity: .slow, thenHoldForDuration: 1)
        RunLoop.current.run(until: .now + 1.5)
    }

    @MainActor
    func testTheSwitcherShowsAPlainCoverAndTheTypedWordsStay_US25_AC88() throws {
        let app = launch()
        XCTAssertGreaterThan(try colours("1-app-in-front"), 5, "a screenshot of the app still shows it")
        openSwitcher(app)
        XCTAssertLessThan(try colours("2-switcher"), 4, "the switcher shows the cover")
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        let add = app.buttons.matching(NSPredicate(format: "label IN %@", ["Add a supplement", "Add another supplement"])).firstMatch
        for _ in 0..<20 where !(add.exists && add.isHittable) { app.swipeUp() }
        add.tap()
        let box = app.textFields.firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 5))
        box.tap()
        box.typeText("Ging")
        openSwitcher(app)
        XCTAssertLessThan(try colours("3-switcher-over-a-sheet"), 4, "the cover lies over a sheet")
        XCUIDevice.shared.press(.home)
        RunLoop.current.run(until: .now + 2)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        // Typed with no tap first: only a box that kept its cursor takes it.
        app.typeText("er")
        XCTAssertEqual(box.value as? String, "Ginger")
        keepScreenshot(XCUIScreen.main.screenshot(), named: "4-back-in-the-sheet")
    }

    @MainActor
    func testTheAppShowsBehindAPopUpItAskedFor_US25_AC88() throws {
        let app = launch()
        app.buttons["Sync"].firstMatch.tap()
        let connect = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Connect Dropbox")).firstMatch
        XCTAssertTrue(connect.waitForExistence(timeout: 5))
        connect.tap()
        let cancel = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 10), "iOS asks about the sign-in")
        XCTAssertGreaterThan(try colours("5-behind-the-sign-in-question", top: true), 4, "the app shows above iOS's question")
        cancel.tap()
        XCTAssertTrue(connect.waitForExistence(timeout: 5))
        openSwitcher(app)
        XCTAssertLessThan(try colours("6-switcher-after-the-question"), 4)
    }
}
