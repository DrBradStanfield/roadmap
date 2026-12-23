import CryptoKit
import XCTest
@testable import HealthRoadmap

final class TypedNumberTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let portedCases = 110
    static let tableSHA256 = "91e9b91fa8f772bdb07fbde0fa592dc9c2e2d63cce63192a95b9d9db9b46b732"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "typed-number-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed case, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    func testTheTypingWidthsAreHealthCores_US25_AC33() throws {
        let fields = try XCTUnwrap(try table()["fields"] as? [String: Row])
        XCTAssertEqual(Set(fields.keys), ["pressure", "value", "dose"], "a field the phone does not hold")
        for (name, kind) in [("pressure", TypedNumber.pressure), ("value", TypedNumber.value), ("dose", TypedNumber.dose)] {
            let field = try XCTUnwrap(fields[name])
            XCTAssertEqual(kind.whole, field["whole"] as? Int, "\(name) whole digits")
            XCTAssertEqual(kind.decimals, field["decimals"] as? Int, "\(name) decimals")
            XCTAssertEqual(kind.limit, field["limit"] as? Double, "\(name) limit")
        }
        XCTAssertEqual(TypedNumber.doseMax, fields["dose"]?["limit"] as? Double, "SUPPLEMENT_DOSE_MAX (US-06 AC25)")
    }

    func testTheTypingRuleIsHealthCores_US25_AC39() throws {
        for row in try XCTUnwrap(try table()["cases"] as? [Row]) {
            // Foundation drops a leading U+FEFF. Only "\u{FEFF}7" should arrive as "7".
            let read = try XCTUnwrap(row["text"] as? String), text = read == "7" ? "\u{FEFF}7" : read
            let accepts = try XCTUnwrap(row["accepts"] as? [String: Bool])
            XCTAssertEqual(Set(accepts.keys), ["pressure", "value", "dose"], "a field the phone does not hold")
            for (name, kind) in [("pressure", TypedNumber.pressure), ("value", TypedNumber.value), ("dose", TypedNumber.dose)] {
                XCTAssertEqual(kind.accepts(text), accepts[name], "\(name): \(text.debugDescription)")
            }
        }
    }

    func testTheDoseRuleIsHealthCores_US06_AC27() throws {
        let table = try table()
        let words = try XCTUnwrap(table["doseRefused"] as? String, "SUPPLEMENT_DOSE_REFUSED")
        XCTAssertEqual(words, SupplementSheetTableTests.doseRefused)
        for row in try XCTUnwrap(table["cases"] as? [Row]) {
            let read = try XCTUnwrap(row["text"] as? String), text = read == "7" ? "\u{FEFF}7" : read
            let sent = try SupplementDoseEngine.sent(text, stored: nil)
            if try XCTUnwrap(row["dose"] as? Bool) {
                guard case .send = sent else { return XCTFail("\(text.debugDescription) is refused") }
            } else {
                XCTAssertEqual(sent, .refused(words), text.debugDescription)
            }
        }
    }

    func testTheRangeWaitIsHealthCores_US02_AC19() throws {
        let table = try table(), ranges = try ranges(table)
        for row in try XCTUnwrap(table["cases"] as? [Row]) {
            let read = try XCTUnwrap(row["text"] as? String), text = read == "7" ? "\u{FEFF}7" : read
            // stillFits means more digits could still fix the number. Null means no range.
            let fits = try XCTUnwrap(row["stillFits"] as? [Any])
            XCTAssertEqual(fits.count, ranges.count)
            for (i, range) in ranges.enumerated() {
                guard let range else { XCTAssertTrue(fits[i] is NSNull); continue }
                XCTAssertEqual(TypedNumber.mayStillFit(text, min: range.lowerBound, max: range.upperBound), fits[i] as? Bool, "\(text.debugDescription) in \(range)")
            }
        }
    }

    private func ranges(_ table: Row) throws -> [ClosedRange<Double>?] {
        try XCTUnwrap(table["ranges"] as? [Any]).map { range in
            guard let range = range as? Row else { return nil }
            return try XCTUnwrap(range["min"] as? Double)...XCTUnwrap(range["max"] as? Double)
        }
    }

    func testArabicIndicTwinsReadAsTheirASCIIRow_US25_AC33() throws {
        let table = try table(), ranges = try ranges(table)
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        var checked = 0
        for row in cases {
            let text = try XCTUnwrap(row["text"] as? String)
            let reads = try XCTUnwrap(row["reads"] as? [Any]), questions = try XCTUnwrap(row["questions"] as? [Any])
            for zero in [0x0660, 0x06F0] as [UInt32] {
                let twin = String(String.UnicodeScalarView(text.unicodeScalars.map { scalar -> Unicode.Scalar in
                    if ("0"..."9").contains(scalar) { return Unicode.Scalar(zero + scalar.value - 0x30)! }
                    return scalar == "." ? "\u{066B}" : scalar
                }))
                guard twin != text else { continue }
                checked += 1
                for (i, range) in ranges.enumerated() {
                    let label = "\(twin.debugDescription) (twin of \(text.debugDescription)) in \(String(describing: range))"
                    XCTAssertEqual(TypedNumber.read(twin, range: range), reads[i] as? Double, label)
                    XCTAssertEqual(TypedNumber.question(twin, range: range), questions[i] as? String, label)
                }
            }
        }
        XCTAssertGreaterThan(checked, 100, "both digit sets, every table text with a digit or a point")
    }

    func testEveryTextReadsAsTheWebsReaderSays_US25_AC33() throws {
        let table = try table()
        let ranges = try ranges(table)
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the port against it, then update portedCases")
        for row in cases {
            let text = try XCTUnwrap(row["text"] as? String)
            let reads = try XCTUnwrap(row["reads"] as? [Any]), questions = try XCTUnwrap(row["questions"] as? [Any])
            XCTAssertEqual(reads.count, ranges.count)
            XCTAssertEqual(questions.count, ranges.count)
            for (i, range) in ranges.enumerated() {
                let label = "\(text.debugDescription) in \(String(describing: range))"
                let read = TypedNumber.read(text, range: range), expected = reads[i] as? Double
                XCTAssertEqual(read, expected, label)
                if let read, let expected { XCTAssertEqual(read.sign, expected.sign, "\(label): the sign of zero") }
                XCTAssertEqual(TypedNumber.question(text, range: range), questions[i] as? String, label)
            }
        }
    }
}
