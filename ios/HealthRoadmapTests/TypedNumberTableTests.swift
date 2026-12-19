import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC33: the phone's number boxes hold to the table generated from health-core
/// (packages/health-core/src/__fixtures__/typed-number-cases.json, made by
/// typed-number-cases.test.ts and copied here by ios/scripts/build-engine.mjs). The typing
/// widths are native constants, since a keystroke guard cannot wait on the engine; they must
/// equal the table's `fields`. `TypedNumber.read` and `question` must answer every case as the
/// web's reader does. A case count and a table hash other than this port's fail, so a changed
/// table never passes unread; typed-number-cases.test.ts checks the same hash in CI.
final class TypedNumberTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// Typed texts this port was checked against; a table with more or fewer fails.
    private let portedCases = 110
    /// SHA-256 of the table file's bytes this port was checked against. After a regenerated table,
    /// check the port against each changed case, then update this pin.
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

    /// US-25 AC39: each box takes as typed what health-core's `acceptsTyped` takes for its
    /// field (each case's `accepts`), the one written rule.
    func testTheTypingRuleIsHealthCores_US25_AC39() throws {
        for row in try XCTUnwrap(try table()["cases"] as? [Row]) {
            // Foundation's JSON reader drops a leading U+FEFF from a string (probed 2026-12-03),
            // so the table's "\u{FEFF}7", the one text with one, arrives as "7"; put it back.
            let read = try XCTUnwrap(row["text"] as? String), text = read == "7" ? "\u{FEFF}7" : read
            let accepts = try XCTUnwrap(row["accepts"] as? [String: Bool])
            XCTAssertEqual(Set(accepts.keys), ["pressure", "value", "dose"], "a field the phone does not hold")
            for (name, kind) in [("pressure", TypedNumber.pressure), ("value", TypedNumber.value), ("dose", TypedNumber.dose)] {
                XCTAssertEqual(kind.accepts(text), accepts[name], "\(name): \(text.debugDescription)")
            }
        }
    }

    /// US-06 AC27, AC35: the dose sheet's Save, asked of the bundled engine with no dose stored, refuses what the web's
    /// dose box refuses (each case's `dose`, health-core's isTypedSupplementDoseAllowed), in health-core's words
    /// (`doseRefused`); a dose it allows is sent.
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

    /// US-02 AC19: a range's words wait while more digits could still fix the number, by
    /// health-core's `mayStillFit` (each case's `stillFits`, null where there is no range).
    func testTheRangeWaitIsHealthCores_US02_AC19() throws {
        let table = try table(), ranges = try ranges(table)
        for row in try XCTUnwrap(table["cases"] as? [Row]) {
            let read = try XCTUnwrap(row["text"] as? String), text = read == "7" ? "\u{FEFF}7" : read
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

    /// health-core's reader maps Arabic-Indic and extended digits and the Arabic decimal
    /// mark to ASCII first, so each such twin of a table text reads, and is asked about, as its
    /// ASCII row says, under every range (US-25 AC21, AC33).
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
