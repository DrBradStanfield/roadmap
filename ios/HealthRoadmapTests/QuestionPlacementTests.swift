import XCTest
@testable import HealthRoadmap

/// US-77 AC31 (the owner's ruling, 2026-12-18): where My health puts each question card, on the page model
/// (`HealthPage.Questions`), not on pixels. Waist-to-height sits under Weight's rows; protein below the alcohol card
/// (else the nutrition cards) and above Medications; the other topics' questions last. A known minor is offered protein
/// alone (US-79 AC7).
final class QuestionPlacementTests: XCTestCase {
    private static func card(_ category: String, _ ids: String..., priority: String = "info") -> String {
        let suggestions = ids.map { #"{"id":"\#($0)","category":"\#(category)","priority":"\#(priority)","title":"T","description":"D"}"# }
        return #"{"category":"\#(category)","priority":"\#(priority)","suggestions":[\#(suggestions.joined(separator: ","))]}"#
    }

    /// The page for a plan whose Weight topic holds `weight` (cards as JSON), with the app's bundled question cards.
    private func page(weight: [String], extra: [String] = []) throws -> HealthPage {
        let all = (weight + extra).joined(separator: ",")
        let layout = try JSONDecoder().decode(TopicLayout.self, from: Data(#"{"sections":[{"topic":"weight","cards":[\#(weight.joined(separator: ","))]}],"medicines":[],"screenings":[]}"#.utf8))
        let section = try JSONDecoder().decode(PlanSection.self, from: Data(#"{"key":"info","title":"Foundation","cards":[\#(all)]}"#.utf8))
        let catalogue = try XCTUnwrap(QuestionCatalogue.bundled, "the app bundles question-cards.json")
        return HealthPage(data: nil, plan: .planned(tiles: [], sections: [section]), layout: layout, whtr: nil, questions: catalogue)
    }

    private func questions(_ page: HealthPage, _ topic: HealthTopic) -> (under: [String], among: [String], above: Int, last: [String]) {
        let placed = page.questions[topic] ?? HealthPage.Questions()
        return (placed.underRows.map(\.id), placed.amongCards.map(\.id), placed.cardsAbove, placed.last.map(\.id))
    }

    func testRatioUnderTheRowsAndProteinBelowTheAlcoholCard_US77_AC31() throws {
        // As the record plan lays Weight out: the waist prompt, then the nutrition card that holds alcohol, then a general card.
        let page = try page(weight: [Self.card("general", "measure-waist", priority: "attention"),
                                     Self.card("nutrition", "protein-target", "fiber", "reduce-alcohol"),
                                     Self.card("general", "add-birth-year")])
        let weight = questions(page, .weight)
        XCTAssertEqual(weight.under, ["weight-sugar"], "the ratio's button under the rows")
        XCTAssertEqual(weight.among, ["protein"])
        XCTAssertEqual(weight.above, 2, "protein right after the card holding alcohol, before the cards after it and Medications")
        XCTAssertEqual(weight.last, [])
        XCTAssertEqual(questions(page, .cholesterol).last, ["apob"])
        XCTAssertEqual(questions(page, .bloodPressure).last, ["blood-pressure"])
        XCTAssertEqual(questions(page, .sleep).under + questions(page, .sleep).among + questions(page, .sleep).last, [])
    }

    func testTheAlcoholCardWinsOverALaterNutritionCard_US77_AC31() throws {
        let page = try page(weight: [Self.card("nutrition", "reduce-alcohol"), Self.card("nutrition", "fiber"), Self.card("general", "x")])
        XCTAssertEqual(questions(page, .weight).above, 1)
    }

    func testWithNoAlcoholCardProteinGoesBelowTheNutritionCards_US77_AC31() throws {
        let page = try page(weight: [Self.card("nutrition", "protein-target", "fiber"), Self.card("general", "x")])
        XCTAssertEqual(questions(page, .weight).above, 1)
        let plain = try self.page(weight: [Self.card("general", "x"), Self.card("general", "y")])
        XCTAssertEqual(questions(plain, .weight).above, 2, "no nutrition card: after every card, so still above Medications")
        let none = HealthPage(data: nil, plan: .needsDetails, layout: nil, whtr: nil, questions: QuestionCatalogue.bundled)
        XCTAssertEqual(questions(none, .weight).under, ["weight-sugar"], "no plan: the questions still show")
        XCTAssertEqual(questions(none, .weight).among, ["protein"])
        XCTAssertEqual(questions(none, .weight).above, 0)
    }

    /// US-79 AC7: the record plan gives a known minor the adults-only card in place of the plan, and then only protein is offered.
    func testAKnownMinorIsOfferedProteinAlone_US79_AC7() throws {
        let page = try page(weight: [Self.card("general", "adults-only")])
        XCTAssertEqual(questions(page, .weight).under, [])
        XCTAssertEqual(questions(page, .weight).among, ["protein"])
        XCTAssertEqual(questions(page, .cholesterol).last, [])
        XCTAssertEqual(questions(page, .bloodPressure).last, [])
    }

    /// The ratio's button opens the ratio line first, then the weight and blood sugar write-up, its former lead first.
    func testTheRatioCardLeadsWithTheRatioLine_US77_AC31() throws {
        let card = try XCTUnwrap(QuestionCatalogue.bundled?.cards.first { $0.id == "weight-sugar" })
        XCTAssertEqual(card.label, "What is waist-to-height ratio?")
        XCTAssertEqual(card.lead, "Your waist measurement divided by your height. It shows how much weight you carry around your middle, which BMI cannot show.")
        XCTAssertEqual(card.intro, "In a large trial, aiming for 7% weight loss and 150 minutes of activity a week cut new cases of type 2 diabetes by 58%.")
        XCTAssertEqual(card.sections.map(\.heading), ["Food", "Exercise", "Medicines", "About these medicines"])
        XCTAssertNil(try XCTUnwrap(QuestionCatalogue.bundled?.cards.first { $0.id == "protein" }).intro)
    }
}
