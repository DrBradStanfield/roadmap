import XCTest
@testable import HealthRoadmap

final class HoldTableTests: XCTestCase {
    func testEachRow_US25_AC16f_AC21() {
        // (drawn, problem, recordJSON empty, predatesErase) -> hold
        let rows: [(Bool, Bool, Bool, Bool, RecordStore.Hold)] = [
            (false, false, false, false, .heldUndrawn),
            (false, false, false, true, .predatesErase),
            (false, false, true, false, .empty),
            (false, false, true, true, .predatesErase),
            (false, true, false, false, .unreadable(kept: true)),
            (false, true, false, true, .predatesErase),
            (false, true, true, false, .unreadable(kept: false)),
            (false, true, true, true, .predatesErase),
            (true, false, false, false, .readable),
            (true, false, false, true, .predatesErase),
            // A drawing requires a stored record. screen("") throws.
            // If they disagree, refuse edits.
            (true, false, true, false, .empty),
            (true, false, true, true, .predatesErase),
            (true, true, false, false, .unreadable(kept: true)),
            (true, true, false, true, .predatesErase),
            (true, true, true, false, .unreadable(kept: false)),
            (true, true, true, true, .predatesErase),
        ]
        for (drawn, problem, empty, predatesErase, hold) in rows {
            XCTAssertEqual(
                RecordStore.hold(drawn: drawn, problem: problem, recordJSONEmpty: empty, predatesErase: predatesErase), hold,
                "drawn \(drawn), problem \(problem), json \(empty ? "empty" : "set"), predatesErase \(predatesErase)"
            )
        }
    }

    /// Charts must never read an unreadable record or one an erase replaced.
    func testChartsAllowed_US25_AC21() {
        let rows: [(RecordStore.Hold, Bool)] = [
            (.readable, true), (.heldUndrawn, true), (.empty, true),
            (.unreadable(kept: true), false), (.unreadable(kept: false), false), (.predatesErase, false),
        ]
        for (hold, allowed) in rows { XCTAssertEqual(RecordStore.chartsAllowed(hold), allowed, "\(hold)") }
    }
}
