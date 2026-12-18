import XCTest
@testable import HealthRoadmap

/// The question cards are short static education (Brad 2026-12-09): a lead, 3 to 5 headed sections of short lines, no
/// Metformin, nothing about the reader's own record, sources at the end. The text lives once in health-core (US-79 AC6,
/// pinned word for word by library/question-cards.test.ts); the app reads it in the screen answer's `plan.questions`, from the same call as the plan.
final class QuestionCardTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_792_585_800) // 2026-10-21T12:30:00Z

    private static func lines(_ block: LibraryPage.Block) -> [String] {
        switch block {
        case .paragraph(let text), .note(let text): [text]
        case .bullets(let items), .steps(let items): items
        case .view(_, let paragraphs): paragraphs
        }
    }

    /// The bundled engine's answer for the sample record (a woman of 42), through the screen the app draws.
    private func answer() throws -> QuestionCards {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        let record = try String(contentsOf: url, encoding: .utf8)
        let drawn = try HealthEngine(bundle: .main).blocking { [now] in try $0.screen(recordJSON: record, now: now, deviceId: "question-test") }
        return try XCTUnwrap(drawn.questions, "the bundled engine sends plan.questions")
    }

    /// US-79 AC6, AC7: the screen carries the engine's cards for an adult, each placed in one topic the app knows.
    func testTheEngineSendsEveryCardForAnAdult_US79_AC6() throws {
        let answer = try answer()
        XCTAssertEqual(answer.cards.map(\.id), ["weight-sugar", "protein", "apob", "blood-pressure"], "no eGFR or Lp(a) card")
        let placed = HealthPage.Questions.placed(answer)
        XCTAssertEqual(Set(placed.keys), [.weight, .cholesterol, .bloodPressure])
        let shown = placed.values.flatMap { $0.underRows + $0.amongCards + $0.last }.map(\.id)
        XCTAssertEqual(shown.sorted(), answer.cards.map(\.id).sorted(), "every card sent sits once")
    }

    func testEveryCardIsShortSpecificAndStatic() throws {
        let cards = try answer().cards
        XCTAssertFalse(cards.isEmpty, "the engine sends cards to check")
        for card in cards {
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

    /// US-79 AC7: a screen answer with no question cards (an engine before them) or ones that do not read keeps its
    /// plan and leaves My health whole, with no question row.
    func testNoQuestionsOrUnreadableOnesShowNoQuestionRows_US79_AC7() throws {
        let plan = { (questions: String) in try JSONDecoder().decode(ScreenPlan.self, from: Data(#"{"sections":[],"tiles":[]\#(questions)}"#.utf8)) }
        for (what, questions) in [("an engine before them", ""), ("not an object", #","questions":"not json""#),
                                  ("a card without its text", #","questions":{"cards":[{"id":"x"}],"topics":{}}"#)] {
            let read = try plan(questions)
            XCTAssertNil(read.questions, what)
            XCTAssertEqual(read.sections, [], "\(what): the plan still reads")
        }
        let page = HealthPage(data: nil, plan: .needsDetails, layout: nil, whtr: nil, questions: nil)
        XCTAssertTrue(page.questions.isEmpty)
        XCTAssertTrue(page[.weight].isEmpty, "the page still builds")
    }
}
