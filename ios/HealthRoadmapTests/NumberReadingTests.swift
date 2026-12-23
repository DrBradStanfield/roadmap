import XCTest
@testable import HealthRoadmap

final class NumberReadingTests: XCTestCase {
    private static let texts = [
        "١٢٫٥", "۱۲٫۵", "١,٥", "٣", "５", "१२", "١,٢٣٤", "١,٢٣٤,٥٦٧", "-١٢", " ٧ ",
        "3,4", "1e3", "-0",
    ]

    func testSwiftReadsEveryTextAsTheEngineDoes() throws {
        let engine = try HealthEngine()
        for text in Self.texts {
            let expected = try engine.blocking { try $0.number(from: text) }
            let read = TypedNumber.read(text)
            XCTAssertEqual(read, expected, "\(text.debugDescription)")
            if let read, let expected { XCTAssertEqual(read.sign, expected.sign, "\(text.debugDescription): the sign of zero") }
        }
        XCTAssertEqual(TypedNumber.read("١٢٫٥"), 12.5)
        XCTAssertEqual(TypedNumber.read("١,٢٣٤", range: 10...2650), 1234, "the mapped digits read against a range as ASCII ones do")
    }

    func testMappedDigitsAreAskedAboutAsTheirASCIITwin() {
        XCTAssertEqual(TypedNumber.question("١,٢٣٤"), "Did you mean 1234 or 1.234?")
        XCTAssertEqual(TypedNumber.question("۱,۲۳۴"), "Did you mean 1234 or 1.234?")
        XCTAssertEqual(TypedNumber.question("١,٢٣٤,٥٦٧"), "Type the number without commas.")
        XCTAssertNil(TypedNumber.question("١,٥"))
    }
}
