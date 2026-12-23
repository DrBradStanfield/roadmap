import XCTest
@testable import HealthRoadmap

final class LabUploadPickTests: XCTestCase {
    private typealias Pick = LabUploadSheet.Pick

    func testEachCallSiteMovesThePickAsTheTableSays_US52_AC10() {
        let all: [Pick?] = [nil, .files, .photos, .scan]
        for from in all {
            for source in [Pick.files, .photos, .scan] {
                XCTAssertEqual(Pick.transition(from, .raise(source)), source, "\(String(describing: from)) + raise \(source)")
                XCTAssertEqual(Pick.transition(from, .lower(source)), from == source ? nil : from, "\(String(describing: from)) + lower \(source)")
            }
        }
    }
}
