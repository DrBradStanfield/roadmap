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

    /// The colours right of the middle, in coarse steps, above any keyboard: the app's card is there whether or not another app's stands beside it. A plain cover is one or two.
    @MainActor
    private func colours(_ name: String) throws -> Int {
        let shot = XCUIScreen.main.screenshot()
        keepScreenshot(shot, named: name)
        let image = try XCTUnwrap(shot.image.cgImage)
        let middle = try XCTUnwrap(image.cropping(to: CGRect(x: image.width * 6 / 10, y: image.height * 2 / 10, width: image.width / 4, height: image.height * 3 / 10)))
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
        let box = app.searchFields["Search or type a name"].firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 20))
        box.tap()
        box.typeText("Ging")
        openSwitcher(app)
        XCTAssertLessThan(try colours("3-switcher-over-a-sheet"), 4, "the cover lies over a sheet")
        XCUIDevice.shared.press(.home)
        RunLoop.current.run(until: .now + 2)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        // The drawn keys, with no tap on the box first: only a box that kept its cursor takes them. After a return, `typeText` types nothing, cover or no cover.
        for key in ["e", "r"] {
            let small = app.keyboards.keys[key]
            (small.exists ? small : app.keyboards.keys[key.uppercased()]).tap()
        }
        let whole = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value ==[c] %@", "Ginger"), object: box)
        XCTAssertEqual(XCTWaiter.wait(for: [whole], timeout: 10), .completed, "the box took the rest of the word: \(String(describing: box.value))")
        keepScreenshot(XCUIScreen.main.screenshot(), named: "4-back-in-the-sheet")
    }
}
