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
}
