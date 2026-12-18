import XCTest
@testable import HealthRoadmap

/// US-77 AC32: the app draws the question cards where the engine puts them (health-core placeQuestionCards, whose
/// table test is library/question-cards.test.ts); it keeps no rule. Checked on the page model, not on pixels.
final class QuestionPlacementTests: XCTestCase {
    private func card(_ id: String) -> String {
        #"{"id":"\#(id)","label":"L","lead":"P","sections":[],"sources":[]}"#
    }

    private func answer(_ topics: String, cards: [String] = ["a", "b", "c"]) throws -> QuestionCards {
        try JSONDecoder().decode(QuestionCards.self, from: Data(#"{"cards":[\#(cards.map(card).joined(separator: ","))],"topics":\#(topics)}"#.utf8))
    }

    func testThePageHoldsEachTopicsPlacementAsSent_US77_AC32() throws {
        let sent = try answer(#"{"weight":{"underRows":["a"],"amongCards":["b"],"cardsAbove":2,"last":[]},"cholesterol":{"underRows":[],"amongCards":[],"cardsAbove":0,"last":["c"]}}"#)
        let page = HealthPage(data: nil, plan: .needsDetails, layout: nil, whtr: nil, questions: sent)
        let weight = try XCTUnwrap(page.questions[.weight])
        XCTAssertEqual(weight.underRows.map(\.id), ["a"])
        XCTAssertEqual(weight.amongCards.map(\.id), ["b"])
        XCTAssertEqual(weight.cardsAbove, 2)
        XCTAssertEqual(page.questions[.cholesterol]?.last.map(\.id), ["c"])
        XCTAssertNil(page.questions[.bloodPressure], "a topic the answer leaves out has none")
    }

    func testAnAnswerThatDoesNotHoldTogetherShowsNoQuestionRows_US77_AC32() throws {
        let dangling = try answer(#"{"weight":{"underRows":["gone"],"amongCards":[],"cardsAbove":0,"last":[]}}"#)
        XCTAssertTrue(HealthPage.Questions.placed(dangling).isEmpty, "a card the answer does not send")
        let negative = try answer(#"{"weight":{"underRows":[],"amongCards":["a"],"cardsAbove":-1,"last":[]}}"#)
        XCTAssertTrue(HealthPage.Questions.placed(negative).isEmpty, "a negative count")
        let newer = try answer(#"{"hearing":{"underRows":["a"],"amongCards":[],"cardsAbove":0,"last":[]},"weight":{"underRows":[],"amongCards":[],"cardsAbove":0,"last":["b"]}}"#)
        XCTAssertEqual(Array(HealthPage.Questions.placed(newer).keys), [.weight], "a topic this build does not know is left out")
    }

    /// US-79 AC7 through the bundled engine: a record that knows its person is under 18 is offered protein alone, even
    /// with no plan (no height), and protein sits after every Weight card.
    func testAKnownMinorWithNoPlanIsOfferedProteinAlone_US79_AC7() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        var person = record["profile"] as? [String: Any] ?? [:]
        person["birthYear"] = Calendar.current.component(.year, from: .now) - 15
        person.removeValue(forKey: "heightCm")
        record["profile"] = person
        let json = String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
        let drawn = try HealthEngine(bundle: .main).blocking { try $0.screen(recordJSON: json, now: .now, deviceId: "minor-test") }
        XCTAssertNil(drawn.topics, "no height: no plan layout")
        let answer = try XCTUnwrap(drawn.questions)
        XCTAssertEqual(answer.cards.map(\.id), ["protein"])
        let placed = HealthPage.Questions.placed(answer)
        XCTAssertEqual(placed[.weight]?.amongCards.map(\.id), ["protein"])
        XCTAssertEqual(placed[.cholesterol]?.last.map(\.id), [])
        XCTAssertEqual(placed[.bloodPressure]?.last.map(\.id), [])
    }
}
