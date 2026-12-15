import XCTest
@testable import HealthRoadmap

final class HealthRecordsButtonsTests: XCTestCase {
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
                let buttons = HealthRecordsButtons.buttons(for: lab, medicine: medicine)
                XCTAssertEqual(buttons.labs, labButton, pair)
                XCTAssertEqual(buttons.medicines, medicineButton, pair)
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
