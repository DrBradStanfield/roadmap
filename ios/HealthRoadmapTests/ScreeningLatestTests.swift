import XCTest
@testable import HealthRoadmap

/// US-77 AC10: the sheet's "Latest test" is the current test, the one the plan uses (the engine marks it), not the
/// newest month; "Past tests" lists the others, newest first. An engine before the mark marks none: the first entry.
final class ScreeningLatestTests: XCTestCase {
    private func entry(_ date: String, _ method: String, current: Bool?) -> ScreeningHistoryEntry {
        ScreeningHistoryEntry(id: "\(method)-\(date)", method: method, methodLabel: method, date: date, dateLabel: date,
                              result: "normal", resultLabel: "Normal", derived: false, current: current)
    }

    func testLatestIsTheMarkedCurrentTestAfterAYearTypoFix_US77_AC10() {
        // Colonoscopy Jun 2021; FIT Sep 2025 corrected to Mar 2019: the FIT stays current, listed below the colonoscopy.
        let entries = [entry("2021-06", "colonoscopy_10yr", current: false), entry("2019-03", "fit_annual", current: true)]
        let (latest, past) = entries.latestAndPast
        XCTAssertEqual(latest, ScreeningTest(method: "fit_annual", date: "2019-03", result: "normal", id: "fit_annual-2019-03"))
        XCTAssertEqual(past.map(\.test), [ScreeningTest(method: "colonoscopy_10yr", date: "2021-06", result: "normal", id: "colonoscopy_10yr-2021-06")])
    }

    func testNoCurrentTestMeansNoLatest_US77_AC10() {
        let entries = [entry("2025-09", "fit_annual", current: false), entry("2024-09", "fit_annual", current: false)]
        let (latest, past) = entries.latestAndPast
        XCTAssertNil(latest)
        XCTAssertEqual(past.map(\.date), ["2025-09", "2024-09"])
    }

    func testAnOlderEngineWithNoMarkShowsTheFirstEntry_US77_AC10() {
        let entries = [entry("2025-09", "fit_annual", current: nil), entry("2024-09", "fit_annual", current: nil)]
        let (latest, past) = entries.latestAndPast
        XCTAssertEqual(latest?.date, "2025-09")
        XCTAssertEqual(past.map(\.date), ["2024-09"])
    }
}
