import XCTest
@testable import HealthRoadmap

/// The question cards are short static education (Brad 2026-12-09): a lead, 3 to 5 headed sections of short
/// lines, the medicines in the plan's order, no Metformin, nothing about the reader's own record, sources at the end.
/// The text lives once in health-core (US-79 AC6, pinned by question-cards.test.ts); the app reads the bundled copy.
final class QuestionCardTests: XCTestCase {
    private static func lines(_ block: LibraryPage.Block) -> [String] {
        switch block {
        case .paragraph(let text), .note(let text): [text]
        case .bullets(let items), .steps(let items): items
        case .view(_, let paragraphs): paragraphs
        }
    }

    private static func steps(_ card: QuestionCard, _ heading: String) -> [String] {
        card.sections.first { $0.heading == heading }?.blocks.compactMap { if case .steps(let items) = $0 { items } else { nil } }.first ?? []
    }

    private func bundled() throws -> QuestionCatalogue { try XCTUnwrap(QuestionCatalogue.bundled, "the app bundles question-cards.json") }

    private func card(_ id: String) throws -> QuestionCard { try XCTUnwrap(bundled().cards.first { $0.id == id }, id) }

    /// US-79 AC6: the app decodes every card from the bundled copy, with its sections' block kinds and its sources.
    func testTheBundledCopyDecodesEveryCard_US79_AC6() throws {
        let catalogue = try bundled()
        XCTAssertEqual(catalogue.cards.map(\.id), ["weight-sugar", "protein", "apob", "blood-pressure"], "no eGFR or Lp(a) card")
        XCTAssertEqual(try card("apob").label, "How do I lower my ApoB?")
        XCTAssertEqual(try card("protein").sections.map(\.heading), ["Why it matters", "How much", "Where to find it", "Good to know"])
        XCTAssertEqual(try card("blood-pressure").sources.count, 10)
    }

    func testEveryCardIsShortSpecificAndStatic() throws {
        for card in try bundled().cards {
            XCTAssertTrue((3...5).contains(card.sections.count), "\(card.id): \(card.sections.count) sections")
            XCTAssertFalse(card.sources.isEmpty, card.id)
            XCTAssertTrue(card.sources.allSatisfy { $0.link != nil }, card.id)
            let text = [card.lead] + (card.intro.map { [$0] } ?? []) + card.sections.flatMap(\.blocks).flatMap(Self.lines)
            for line in text {
                let lower = line.lowercased()
                for banned in ["metformin", "the plan", "your result", "your hba1c", "you should", "eat less", "move more", "\u{2014}"] {
                    XCTAssertFalse(lower.contains(banned), "\(card.id): \"\(banned)\" in \(line)")
                }
                XCTAssertLessThanOrEqual(line.count, 180, "\(card.id): too long for two lines: \(line)")
            }
            for section in card.sections {
                XCTAssertTrue(section.blocks.contains { if case .bullets = $0 { true } else if case .steps = $0 { true } else { false } }, "\(card.id): \(section.heading) has no list")
            }
        }
    }

    /// US-79 AC7: each topic's cards come from the bundled offer (health-core questionCardsFor): Blood pressure lists
    /// its card (Brad 2026-12-10), Cholesterol shows ApoB alone, and a known minor is offered protein alone.
    func testEachTopicListsItsCards_US79_AC7() throws {
        let catalogue = try bundled()
        let ids = { (topic: HealthTopic, minor: Bool) in catalogue.cards(for: topic, knownMinor: minor).map(\.id) }
        XCTAssertEqual(ids(.bloodPressure, false), ["blood-pressure"])
        XCTAssertEqual(ids(.cholesterol, false), ["apob"])
        XCTAssertEqual(ids(.weight, false), ["weight-sugar", "protein"])
        XCTAssertEqual(ids(.weight, true), ["protein"])
        XCTAssertEqual(ids(.bloodPressure, true), [])
        XCTAssertEqual(ids(.cholesterol, true), [])
        XCTAssertEqual(ids(.sleep, false), [], "a topic the offer does not name has none")
    }

    /// US-79 AC7: a missing or unreadable copy never blanks My health: the page builds, and no question row shows.
    func testAMissingOrBrokenCopyShowsNoQuestionRows_US79_AC7() throws {
        XCTAssertNil(QuestionCatalogue.read(nil))
        XCTAssertNil(QuestionCatalogue.read(Data("not json".utf8)))
        XCTAssertNil(QuestionCatalogue.read(Data(#"{"cards":[{"id":"x"}],"topics":{"adult":{},"minor":{}}}"#.utf8)))
        let page = HealthPage(data: nil, plan: .needsDetails, layout: nil, whtr: nil, questions: nil)
        XCTAssertTrue(page.questions.isEmpty, "no copy: no topic has a question row")
        // An offer naming a card the copy lacks leaves that one out and keeps the rest.
        let partial = try XCTUnwrap(QuestionCatalogue.read(Data(#"{"cards":[],"topics":{"adult":{"weight":["gone"]},"minor":{}}}"#.utf8)))
        XCTAssertEqual(partial.cards(for: .weight, knownMinor: false), [])
    }

    func testWeightCardIsFoodExerciseThenTheMedicineOrder() throws {
        let card = try card("weight-sugar")
        XCTAssertEqual(Array(card.sections.map(\.heading).prefix(3)), ["Food", "Exercise", "Medicines"])
        let food = card.sections[0].blocks.flatMap(Self.lines).joined(separator: " ")
        for fact in ["1.2 g per kg of ideal body weight", "25 to 35 g", "whole, unprocessed"] { XCTAssertTrue(food.contains(fact), fact) }
        let exercise = card.sections[1].blocks.flatMap(Self.lines).joined(separator: " ")
        for fact in ["150 minutes", "2 to 3 resistance"] { XCTAssertTrue(exercise.contains(fact), fact) }
        let medicines = Self.steps(card, "Medicines")
        XCTAssertEqual(medicines.count, 3)
        XCTAssertTrue(medicines[0].hasPrefix("A GLP-1 medicine"))
        XCTAssertTrue(medicines[1].contains("switch to Tirzepatide"))
        XCTAssertTrue(medicines[2].hasPrefix("An SGLT2 inhibitor"))
    }

    func testApoBCardKeepsTheStatinOrder() throws {
        let apoB = try card("apob")
        let order = Self.steps(apoB, "Medicines")
        XCTAssertEqual(order.count, 4)
        for (step, start) in zip(order, ["A low-dose statin", "Ezetimibe", "A higher statin dose", "A PCSK9 inhibitor"]) {
            XCTAssertTrue(step.hasPrefix(start), step)
        }
        XCTAssertEqual(Self.steps(apoB, "If a statin is not tolerated").map { String($0.prefix(8)) }, ["A PCSK9 ", "Ezetimib", "Bempedoi"])
    }

    /// US-07 AC14, US-77: the ApoB card keeps the ruled pregnancy words of the medicine cards, lower case after the
    /// colon (Brad's approved wording, 10 Dec), and Dr Brad's ApoB aim beside the guideline goals.
    func testApoBCardKeepsThePregnancyWords_US07_AC14() throws {
        let good = try card("apob").sections.first { $0.heading == "Good to know" }?.blocks.flatMap(Self.lines) ?? []
        XCTAssertTrue(good.contains("The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor."))
        XCTAssertTrue(good.contains("Bempedoic acid: not recommended in pregnancy; talk to your doctor if you are pregnant or planning to be."))
        XCTAssertTrue(good.contains("Ezetimibe and PCSK9 inhibitors: not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be."))
        XCTAssertTrue(good.contains("Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L)."))
    }
}
