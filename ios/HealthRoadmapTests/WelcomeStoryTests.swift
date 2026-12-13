import XCTest
@testable import HealthRoadmap

/// US-25 AC10: the welcome story's spoken summary keeps the data promise and names
/// the sources (App Review 1.4.1).
final class WelcomeStoryTests: XCTestCase {
    func testTheSummaryNamesWhereTheDataLivesAndWhatFillsIt() {
        XCTAssertTrue(WelcomeStory.summary.contains("never on our servers"))
        XCTAssertTrue(WelcomeStory.summary.contains("Dropbox or Google Drive"))
        XCTAssertTrue(WelcomeStory.summary.contains("Apple Health"))
    }

    /// US-25 AC30: the approved sentence. Record demo draft (2026-12-10): the record sentence in place of the plan one,
    /// waiting on Brad, as it no longer names Dr Brad's views.
    func testTheSummaryIsTheApprovedSentence_US25_AC30() {
        XCTAssertEqual(WelcomeStory.summary, "Add your numbers: Apple Health and lab reports can fill them in. Keep your health record in one place, with general information from published guidelines. Your data stays yours: on this iPhone or in your own Dropbox or Google Drive, never on our servers.")
    }

    /// US-05 AC9 (lead M16): the first scene's units are the engine's answer; the locale's guess
    /// stands only until it comes, or when the engine cannot say.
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

    /// US-05 AC9: the bundled engine's answer for this phone is a word the story reads.
    @MainActor
    func testTheEnginesStartingUnitsAreAWordTheStoryReads_US05_AC9() async throws {
        let units = try await HealthEngine().regionUnits()
        XCTAssertTrue(["si", "conventional"].contains(units ?? ""), "the engine answers for this phone")
    }
}
