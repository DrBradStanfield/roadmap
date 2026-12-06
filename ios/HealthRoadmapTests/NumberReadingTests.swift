import XCTest
@testable import HealthRoadmap

/// US-25 AC21: a typed number is read in Swift (`TypedNumber.read`), so typing never waits
/// on the engine. TypedNumberTableTests holds `read` and `question` to the web's reader on
/// every text, unranged and under ranges (US-25 AC33). These texts also go through the engine's
/// door: health-core's reader maps Arabic-Indic digits and the Arabic decimal mark to ASCII
/// for both clients (US-25 AC39).
final class NumberReadingTests: XCTestCase {
    private static let texts = [
        // Arabic-Indic and extended digits and the Arabic decimal mark; other scripts' digits are not read.
        "١٢٫٥", "۱۲٫۵", "١,٥", "٣", "５", "१२", "١,٢٣٤", "١,٢٣٤,٥٦٧", "-١٢", " ٧ ",
        // The door still reads plain ASCII as the table says.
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

    /// US-02 AC7: the question for mapped digits is the one their ASCII twin gets (health-core
    /// `commaQuestion`, which maps them first, US-25 AC39).
    func testMappedDigitsAreAskedAboutAsTheirASCIITwin() {
        XCTAssertEqual(TypedNumber.question("١,٢٣٤"), "Did you mean 1234 or 1.234?")
        XCTAssertEqual(TypedNumber.question("۱,۲۳۴"), "Did you mean 1234 or 1.234?")
        XCTAssertEqual(TypedNumber.question("١,٢٣٤,٥٦٧"), "Type the number without commas.")
        XCTAssertNil(TypedNumber.question("١,٥"))
    }
}
