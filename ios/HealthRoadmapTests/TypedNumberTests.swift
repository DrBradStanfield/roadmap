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
        XCTAssertTrue(TypedNumber.dose.accepts("0"), "zero types; the engine refuses it on save")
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
}
