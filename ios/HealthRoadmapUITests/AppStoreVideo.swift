import XCTest

/// app-store-video.sh cuts its recording at the VIDEO-MARK lines.
final class AppStoreVideo: AppStoreTestCase {
    @MainActor
    func testRecordTheAppStoreVideoFlow() throws {
        try openMyHealth(if: "APP_STORE_VIDEO")

        openWeight()
        pause(1.5)
        mark("trend")
        pause(0.8)
        let chart = app.coordinate(withNormalizedOffset: CGVector(dx: 0.18, dy: 0.42))
        chart.press(forDuration: 0.3, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.42)),
                    withVelocity: 90, thenHoldForDuration: 1)
        pause(1)
        app.navigationBars["Weight"].buttons.firstMatch.tap()
        pause(1)

        app.buttons["Sync"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Sync"].waitForExistence(timeout: 5), "the Sync screen")
        mark("sync")
        pause(5)
        app.navigationBars["Sync"].buttons["Done"].tap()

        scroll(weeklyCardio, to: 75)
        pause(1)
        weeklyCardio.tap()
        pause(1)
        mark("drawing")
        pause(10)
        mark("drawingend")
        weeklyCardio.tap()

        scroll(bloodPressure, to: 67)
        pause(1.5)
        mark("tour")
        pause(1.2)
        drag(by: 290, velocity: 110)
        pause(1.5)
        drag(by: -290, velocity: 160)
        pause(1)
        mark("tourend")

        scroll(cholesterol, to: 330)
        pause(1)
        mark("upload")
        app.buttons["Upload labs"].firstMatch.tap()
        pause(2)
        pickReport()
        mark("reading")
        let values = showValues()
        pause(1)
        mark("values")
        values.tap()
        pause(3)
        let save = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Save '")).firstMatch
        XCTAssertTrue(save.isHittable, "the review's Save button")
        mark("save")
        save.tap()
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 30), "saved")
        pause(1.5)
        done.tap()
        pause(1.5)
        scroll(cholesterol, to: 206)
        pause(1.5)
        mark("after")
        pause(3.5)
        mark("end")
    }

    private func mark(_ name: String) {
        print("VIDEO-MARK \(name) \(Date().timeIntervalSince1970)")
    }

    private func pause(_ seconds: Double) {
        Thread.sleep(forTimeInterval: seconds)
    }
}
