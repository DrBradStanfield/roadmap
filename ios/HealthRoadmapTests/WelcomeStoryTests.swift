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

    /// US-25 AC30: the plan sentence names Dr Brad's views (Brad 2026-11-30).
    func testTheSummaryIsTheApprovedSentence_US25_AC30() {
        XCTAssertEqual(WelcomeStory.summary, "Add your numbers: Apple Health and lab reports can fill them in. Get your plan, built from published guidelines and Dr Brad's views. Your data stays yours: on this iPhone or in your own Dropbox or Google Drive, never on our servers.")
    }
}
