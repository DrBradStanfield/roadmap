import XCTest
@testable import HealthRoadmap

final class TypedSearchTests: XCTestCase {
    private typealias Search = TypedSearch<String, [String]>
    private typealias Answer = Search.Answer

    /// Each state against each event.
    func testEveryStateAndEvent_US73_AC29() {
        let old = Answer(query: "vit", rows: ["Vitamin D"])
        let searching = Search.searching("fer", shown: old), found = Search.found("vit", ["Vitamin D"]), unavailable = Search.unavailable("vit")
        let rows: [(Search, Search.Event, Search, String)] = [
            (found, .asked("fer"), searching, "the last answer stays drawn"),
            (unavailable, .asked("fer"), .searching("fer", shown: Answer(query: "vit", rows: nil)), "a search that could not run is asked again"),
            (searching, .asked("ferr"), .searching("ferr", shown: old), "the next letter keeps the same answer drawn"),
            (searching, .answered("fer", ["Ferritin"]), .found("fer", ["Ferritin"]), "its own answer lands"),
            (searching, .answered("fer", []), .found("fer", []), "finding nothing is an answer"),
            (searching, .answered("fer", nil), .unavailable("fer"), "no search"),
            (searching, .answered("vit", ["Vitamin D"]), searching, "an earlier search's answer is dropped"),
            (searching, .answered("vit", nil), searching, "an earlier search's failure is dropped"),
            (found, .answered("vit", []), found, "nothing was asked"),
            (unavailable, .answered("vit", ["Vitamin D"]), unavailable, "nothing was asked"),
        ]
        for (state, event, expected, why) in rows { XCTAssertEqual(Search.transition(state, event), expected, why) }
    }

    func testARowIsPickedOnlyForTheWordsTyped_US06_AC40_US73_AC29() {
        var search = Search.found("", [])
        search.send(.asked("vit"))
        search.send(.answered("vit", ["Vitamin D"]))
        XCTAssertTrue(search.shown.fits("vit"))
        XCTAssertFalse(search.shown.fits("fer"), "typed on, before the search starts")
        search.send(.asked("fer"))
        XCTAssertEqual(search.shown.rows, ["Vitamin D"], "the list does not empty between letters")
        XCTAssertFalse(search.shown.fits("fer"), "nor offer a new test: nothing has answered for these words")
        search.send(.answered("vit", ["Vitamin D"]))
        XCTAssertFalse(search.shown.fits("fer"), "a late answer changes nothing")
        search.send(.answered("fer", []))
        XCTAssertTrue(search.shown.fits("fer"))
        XCTAssertEqual(search.shown.rows, [], "a finished empty search: a new test may be offered")
    }
}
