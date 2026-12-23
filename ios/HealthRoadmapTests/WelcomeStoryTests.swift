import XCTest
@testable import HealthRoadmap

final class WelcomeStoryTests: XCTestCase {
    func testTheSummaryNamesWhereTheDataLivesAndWhatFillsIt() {
        XCTAssertTrue(WelcomeStory.summary.contains("never on our servers"))
        XCTAssertTrue(WelcomeStory.summary.contains("Dropbox or Google Drive"))
        XCTAssertTrue(WelcomeStory.summary.contains("Apple Health"))
    }

    func testTheSummaryIsTheApprovedSentence_US25_AC30() {
        XCTAssertEqual(WelcomeStory.summary, "Add your numbers: Apple Health and lab reports can fill them in. Keep your health record in one place, with general information from published guidelines. Your data stays yours: on this iPhone or in your own Dropbox or Google Drive, never on our servers.")
    }

    func testTheFirstScenesUnitsAreTheEngines_US05_AC9() {
        XCTAssertTrue(WelcomeStory.usUnits(engine: "conventional", guess: false))
        XCTAssertFalse(WelcomeStory.usUnits(engine: "si", guess: true))
        XCTAssertTrue(WelcomeStory.usUnits(engine: nil, guess: true))
        XCTAssertFalse(WelcomeStory.usUnits(engine: nil, guess: false))
        XCTAssertTrue(WelcomeStory.usUnits(engine: "imperial", guess: true), "a word the story does not know keeps the guess")
        XCTAssertFalse(WelcomeStory.usUnits(engine: "", guess: false))
        XCTAssertEqual(WelcomeStory.Sample.rows(us: true).map { "\($0.value) \($0.unit)" }, ["164 lb", "124/80 mmHg", "112 mg/dL"])
        XCTAssertEqual(WelcomeStory.Sample.rows(us: false).map { "\($0.value) \($0.unit)" }, ["74.2 kg", "124/80 mmHg", "2.9 mmol/L"])
    }

    @MainActor
    func testTheEnginesStartingUnitsAreAWordTheStoryReads_US05_AC9() async throws {
        let units = try await HealthEngine().regionUnits()
        XCTAssertTrue(["si", "conventional"].contains(units ?? ""), "the engine answers for this phone")
    }
}
