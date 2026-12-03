import XCTest
@testable import HealthRoadmap

/// US-25 AC40 (lead S33): the row under the reminders switch. Once iOS holds a refusal, the
/// switch asks again with no sheet, so the Settings row shows with reminders off too.
final class RemindersSectionTests: XCTestCase {
    func testARefusalShowsTheSettingsRowWithRemindersOff_US25_AC40() {
        XCTAssertEqual(RemindersSection.permissionRow(optedIn: false, permission: .denied), .openSettings)
    }

    func testEveryCaseOfTheRow_US25_AC40() {
        let table: [(Bool, NotificationPermission?, RemindersSection.PermissionRow?)] = [
            (true, .denied, .openSettings),
            (false, .denied, .openSettings),
            (true, .notAsked, .allow),
            (false, .notAsked, nil), // the switch itself asks
            (true, .allowed, nil),
            (false, .allowed, nil),
            (true, nil, nil),
            (false, nil, nil),
        ]
        for (optedIn, permission, row) in table {
            XCTAssertEqual(RemindersSection.permissionRow(optedIn: optedIn, permission: permission), row,
                           "optedIn \(optedIn), permission \(String(describing: permission))")
        }
    }
}
