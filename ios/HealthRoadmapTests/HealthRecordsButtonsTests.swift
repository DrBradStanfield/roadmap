import XCTest
@testable import HealthRoadmap

final class HealthRecordsButtonsTests: XCTestCase {
    func testMedicineOutcomes_US78_AC17() {
        typealias S = MedicationImport
        for state in [S.idle, .asking, .importing] { XCTAssertNil(state.outcome) }
        XCTAssertEqual(S.imported(1).outcome, "Imported 1 medicine.")
        XCTAssertEqual(S.imported(3).outcome, "Imported 3 medicines.")
        XCTAssertEqual(S.updated.outcome, "Updated your medicines from Health Records.")
        XCTAssertEqual(S.upToDate.outcome, "Your medicines from Health Records are already in your record.")
        XCTAssertEqual(S.nothingFound.outcome, "No medicines found in Health Records.")
        XCTAssertEqual(S.failed.outcome, HealthRecordsText.failed)
    }

    func testUnavailableHidesBothOutcomes_US72_AC21() {
        let page = HealthRecordsDisplay.unavailable
        XCTAssertEqual(page.buttons.start, .hidden)
        XCTAssertEqual(page.buttons.done, .enabled)
        XCTAssertEqual(page.message, "Health Records is not available on this iPhone. Apple offers it in the US, Canada and the UK.")
        XCTAssertNil(page.labs.outcome)
        XCTAssertNil(page.medicine?.outcome)
    }

    func testButtonsForEveryImportPair_US78_AC17() {
        typealias Availability = HealthRecordsButtons.Availability
        let labs: [(HealthRecordsImport, Availability)] = [
            (.idle, .enabled), (.asking, .disabled), (.importing, .disabled),
            (.imported(1, names: []), .hidden), (.upToDate, .hidden), (.noneAdded, .hidden),
            (.nothingFound, .enabled), (.failed("Failed"), .enabled)
        ]
        let medicines: [(MedicationImport?, Availability)] = [
            (nil, .hidden), (.idle, .enabled), (.asking, .disabled), (.importing, .disabled),
            (.imported(1), .hidden), (.updated, .hidden), (.upToDate, .hidden),
            (.nothingFound, .enabled), (.failed, .enabled)
        ]
        for (lab, labButton) in labs {
            for (medicine, medicineButton) in medicines {
                let pair = "\(lab), \(String(describing: medicine))"
                let page = HealthRecordsDisplay.available(lab, medicine)
                XCTAssertNil(page.message, pair)
                XCTAssertEqual(page.labs, lab, pair)
                XCTAssertEqual(page.medicine, medicine, pair)
                let buttons = page.buttons
                let start: Availability
                switch (labButton, medicineButton) {
                case (.hidden, .hidden): start = .hidden
                case (.disabled, _), (_, .disabled): start = .disabled
                default: start = .enabled
                }
                XCTAssertEqual(buttons.start, start, pair)
                let done: Availability
                switch (labButton, medicine == nil ? .enabled : medicineButton) {
                case (.hidden, .disabled), (.disabled, .hidden): done = .disabled
                case (.hidden, _), (_, .hidden): done = .enabled
                default: done = .hidden
                }
                XCTAssertEqual(buttons.done, done, pair)
            }
        }
    }
}
