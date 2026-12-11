import XCTest
@testable import HealthRoadmap

/// US-52 AC10: "Add medical records" holds which source picker is up (Files, Photos, Scan) as one
/// optional `Pick`, so two presenters can never be up at once, and each call site's event moves it
/// as the table says.
final class LabUploadPickTests: XCTestCase {
    private typealias Pick = LabUploadSheet.Pick

    func testEachCallSiteMovesThePickAsTheTableSays_US52_AC10() {
        let all: [Pick?] = [nil, .files, .photos, .scan]
        for from in all {
            for source in [Pick.files, .photos, .scan] {
                // A row's tap (or SwiftUI raising its presenter): that picker, and only it, is up.
                XCTAssertEqual(Pick.transition(from, .raise(source)), source, "\(String(describing: from)) + raise \(source)")
                // Its presenter closed (picked, cancelled, swiped, the scanner's finish): it goes; another that took its place stays.
                XCTAssertEqual(Pick.transition(from, .lower(source)), from == source ? nil : from, "\(String(describing: from)) + lower \(source)")
            }
        }
    }

    func testOnlyOnePresenterIsEverUp_US52_AC10() {
        // Every sequence of two events from every start: at most one presenter's binding reads true.
        let events: [Pick.Event] = [.raise(.files), .raise(.photos), .raise(.scan), .lower(.files), .lower(.photos), .lower(.scan)]
        for start in [nil, Pick.files, .photos, .scan] {
            for first in events {
                for second in events {
                    let pick = Pick.transition(Pick.transition(start, first), second)
                    let up = [Pick.files, .photos, .scan].filter { pick == $0 }
                    XCTAssertLessThanOrEqual(up.count, 1, "\(String(describing: start)) + \(first) + \(second)")
                }
            }
        }
    }
}
