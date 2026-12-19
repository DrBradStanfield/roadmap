import XCTest
@testable import HealthRoadmap

/// Number boxes refuse, while typed, what no value can be (US-25 AC17b). A refused
/// keystroke or paste is undone, never rewritten into another number.
final class TypedNumberTests: XCTestCase {
    func testBloodPressureTakesThreeWholeDigitsAndNoDecimalMark() {
        XCTAssertTrue(TypedNumber.pressure.accepts("120"))
        XCTAssertTrue(TypedNumber.pressure.accepts(""))
        XCTAssertFalse(TypedNumber.pressure.accepts("7912"))
        XCTAssertFalse(TypedNumber.pressure.accepts("12.5"), "no decimal mark in mmHg")
    }

    func testAValueTakesOneDecimalMarkOfEitherKind() {
        XCTAssertTrue(TypedNumber.value.accepts("5.4"))
        XCTAssertTrue(TypedNumber.value.accepts("5,4"), "the web reads a comma too")
        XCTAssertTrue(TypedNumber.value.accepts("10000"), "PSA's range ends at 10000")
        XCTAssertFalse(TypedNumber.value.accepts("1,234.5"), "a pasted thousands mark is refused, not read as 1.234")
        XCTAssertFalse(TypedNumber.value.accepts("5.4.3"))
        XCTAssertFalse(TypedNumber.value.accepts("123456"))
        XCTAssertFalse(TypedNumber.value.accepts("5.1234"))
        XCTAssertFalse(TypedNumber.value.accepts("-7"))
    }

    func testARefusedChangeGoesBackOnlyToAnAcceptedText() {
        XCTAssertEqual(TypedNumber.pressure.revert(old: "120", new: "1200"), "120")
        XCTAssertNil(TypedNumber.pressure.revert(old: "12", new: "120"))
        XCTAssertNil(TypedNumber.dose.revert(old: "100000", new: "1000000"), "a loaded dose over the limit is never restored, so nothing loops")
    }

    func testADoseRunsToTheWebsLimit() {
        XCTAssertTrue(TypedNumber.dose.accepts("50000"))
        XCTAssertTrue(TypedNumber.dose.accepts("2.55"))
        XCTAssertFalse(TypedNumber.dose.accepts("2.555"))
    }

    /// US-06 AC25: the box stops at health-core's SUPPLEMENT_DOSE_MAX, 99999 inclusive.
    func testADoseStopsAtTheSharedLimit() {
        XCTAssertTrue(TypedNumber.dose.accepts("99999"), "the maximum")
        XCTAssertTrue(TypedNumber.dose.accepts("99999."), "a decimal mark on its way to a decimal")
        XCTAssertTrue(TypedNumber.dose.accepts("99999.00"))
        XCTAssertFalse(TypedNumber.dose.accepts("99999.01"), "just over")
        XCTAssertFalse(TypedNumber.dose.accepts("99999,5"), "just over, with a comma")
        XCTAssertTrue(TypedNumber.dose.accepts("0"), "zero types; Save refuses it (US-06 AC27)")
        XCTAssertTrue(TypedNumber.dose.accepts(""), "empty is no dose")
        XCTAssertFalse(TypedNumber.dose.accepts("-5"))
        XCTAssertEqual(TypedNumber.dose.revert(old: "99999", new: "99999.5"), "99999")
    }

    /// US-06 AC25: a dose stored above the limit (an older phone took 99999.99) still loads and shows.
    func testADoseStoredAboveTheLimitStillShows() {
        XCTAssertEqual(SupplementSheet.doseText(100000), "100000")
        XCTAssertEqual(SupplementSheet.doseText(99999.99), "99999.99")
        XCTAssertNil(TypedNumber.dose.revert(old: "99999.99", new: "99999.9"), "a loaded value over the limit is never put back, so nothing loops")
    }

    /// US-06 AC27, AC35: the dose sheet's Save, decided by the bundled engine, sends only what the web's form saves; a
    /// refused dose sends nothing. A stored dose the box still shows goes back as stored, as on the web (AC26).
    func testSaveSendsOnlyWhatTheWebSaves_US06_AC27() throws {
        let refused = SupplementDoseEngine.Sent.refused(SupplementSheetTableTests.doseRefused)
        let cases: [(typed: String, stored: Double?, saves: SupplementDoseEngine.Sent)] = [
            ("", nil, .send(nil)), ("", 5, .send(nil)),
            ("0", nil, refused), ("0.00", 5, refused), ("-5", nil, refused),
            ("100000", nil, refused), ("1.234", nil, refused), (".", nil, refused),
            ("0.5", nil, .send(0.5)), ("2,55", nil, .send(2.55)), ("99999", 5, .send(99999)),
            // Stored doses the rule would refuse, untouched: sent back as stored.
            ("100000", 100000, .send(100000)), ("1.234", 1.234, .send(1.234)), ("99999.99", 99999.99, .send(99999.99)),
            // A stored dose the box shows in exponent form (SupplementSheet.doseText), untouched: sent back as stored.
            ("1e-05", 0.00001, .send(0.00001)), ("1e+20", 1e20, .send(1e20)),
            // The same stored doses, edited: held to the rule.
            ("1000000", 100000, refused), ("1.2345", 1.234, refused), ("1.23", 1.234, .send(1.23)),
        ]
        for (typed, stored, saves) in cases {
            XCTAssertEqual(try SupplementDoseEngine.sent(typed, stored: stored), saves, "\(typed.debugDescription), stored \(String(describing: stored))")
        }
    }

    /// US-06 AC35, US-25 AC74: an engine without the door saves nothing; Save shows the generic engine failure, never a
    /// Swift copy of the rule. The bundled engine has the door.
    func testAnEngineWithoutTheDoseDoorSavesNothing_US06_AC35() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.supplementDoseSaveJson; return o; })(HealthEngine);"
        let broken = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        XCTAssertNil(try broken.blocking { try $0.doorSupplementDoseSaveJson(ask: "{}") })
        XCTAssertThrowsError(try broken.blocking { try $0.supplementDose(typed: "5", stored: nil, shown: "") }) { error in
            XCTAssertEqual(RecordStore.ApplyResult(refusal: error), .refused(message: "Something went wrong inside the app.", existingId: nil))
        }
        XCTAssertEqual(try SupplementDoseEngine.sent("5", stored: nil), .send(5))
    }
}
