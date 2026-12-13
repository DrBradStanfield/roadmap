import XCTest

/// US-25 AC68: on a phone-only record the app cannot interpret, "Delete all my data" asks a second
/// question before it removes the file. Runs on the demo record (`--demo-record`, DEBUG only);
/// `--uninterpretable-record` (DEBUG only, DemoRecord.swift) writes a file that is not JSON in its own
/// folder, so nothing real is touched. The test reads that file from the app's simulator container.
final class EraseUninterpretableUITests: XCTestCase {
    /// EraseText.confirmLocal, the owner's words.
    static let question = "This app can't read your record. Deleting it from this iPhone can't be undone. Copies in a cloud account may return if you reconnect."

    @MainActor
    func testDeleteAsksFirstThenCancelKeepsAndDeleteReplaces_US25_AC68() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo-record", "--ui-testing", "--uninterpretable-record"]
        app.launch()

        let settings = app.buttons["Settings"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 15), "Settings on the page")
        let file = try XCTUnwrap(recordFile(), "the app's record file in its simulator container")
        let before = try Data(contentsOf: file)
        XCTAssertNil(try? JSONSerialization.jsonObject(with: before), "the seeded file is not JSON")
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5), "the settings sheet")
        openErasePage(app)

        // (1) The second question, with its words; (2) Cancel closes it and the file holds the same bytes.
        let alert = ask(app)
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5), "the question is gone")
        XCTAssertEqual(app.alerts.count, 0, "no alert is showing")
        XCTAssertTrue(app.navigationBars["Delete all my data"].exists, "still on the erase page")
        XCTAssertEqual(try Data(contentsOf: file), before, "Cancel leaves the file's bytes as they were")

        // (3) Asked again from the same page, Delete everything replaces the file and the new-user questions start again.
        let again = ask(app)
        XCTAssertEqual(try Data(contentsOf: file), before, "nothing wrote the file after Cancel")
        again.buttons["Delete everything"].tap()
        let words = app.alerts["Delete all my data"]
        XCTAssertTrue(words.waitForExistence(timeout: 15), "the erase's words")
        words.buttons["OK"].tap()
        // Their first page: Apple Health's where the phone has it (as the simulator does), else the sex step.
        let firstStep = app.buttons.matching(NSPredicate(format: "identifier IN %@", ["onboarding.allow", "onboarding.female"])).firstMatch
        XCTAssertTrue(firstStep.waitForExistence(timeout: 10), "the new-user questions start again")
        let after = try Data(contentsOf: file)
        XCTAssertNotEqual(after, before, "the file is replaced")
        let record = try XCTUnwrap(try JSONSerialization.jsonObject(with: after) as? [String: Any], "a record")
        XCTAssertNotNil(record["schemaVersion"], "a record the app writes")
        XCTAssertEqual((record["measurements"] as? [Any])?.count, 0, "a fresh record: no measurements")
        XCTAssertEqual((record["labValues"] as? [Any])?.count, 0, "a fresh record: no lab values")
    }

    /// From Settings: Delete all my data, to the erase page.
    @MainActor
    private func openErasePage(_ app: XCUIApplication) {
        let delete = app.buttons["Delete all my data"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 5), "Delete all my data in Settings")
        for _ in 0..<12 where !(delete.exists && delete.isHittable) { app.swipeUp() }
        delete.tap()
        XCTAssertTrue(app.navigationBars["Delete all my data"].waitForExistence(timeout: 5), "the erase page")
    }

    /// From the erase page: its Delete everything, then the first alert's Delete everything; returns the
    /// alert once the second question's words show. Both questions share the title.
    @MainActor
    private func ask(_ app: XCUIApplication) -> XCUIElement {
        app.buttons["Delete everything"].firstMatch.tap()
        let first = app.alerts["Delete everything?"]
        XCTAssertTrue(first.waitForExistence(timeout: 5), "the first question")
        first.buttons["Delete everything"].tap()
        // A subscript caps a query at 128 characters; the words are longer, so match the label.
        let words = first.staticTexts.matching(NSPredicate(format: "label == %@", Self.question)).firstMatch
        XCTAssertTrue(words.waitForExistence(timeout: 10), "the second question, in the owner's words")
        return first
    }

    /// The simulator keeps every app's container beside this runner's: find the one holding the demo file.
    private func recordFile() -> URL? {
        let apps = URL(fileURLWithPath: NSHomeDirectory()).deletingLastPathComponent()
        let tail = "Library/Application Support/Demo Unreadable/health-roadmap.json"
        let folders = (try? FileManager.default.contentsOfDirectory(at: apps, includingPropertiesForKeys: nil)) ?? []
        return folders.map { $0.appending(path: tail) }.first { FileManager.default.fileExists(atPath: $0.path) }
    }
}
