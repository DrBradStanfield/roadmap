import XCTest
@testable import HealthRoadmap

/// The question cards are short static education (Brad 2026-12-09): a lead, 3 to 5 headed sections of short
/// lines, the medicines in the plan's order, no Metformin, nothing about the reader's own record, sources at the end.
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

    func testEveryCardIsShortSpecificAndStatic() {
        XCTAssertEqual(QuestionCard.all.map(\.id), ["weight-sugar", "protein", "apob", "blood-pressure"], "no eGFR or Lp(a) card")
        for card in QuestionCard.all {
            XCTAssertTrue((3...5).contains(card.sections.count), "\(card.id): \(card.sections.count) sections")
            XCTAssertFalse(card.sources.isEmpty, card.id)
            XCTAssertTrue(card.sources.allSatisfy { $0.link != nil }, card.id)
            let text = [card.lead] + card.numbers.flatMap(\.lines) + [card.numbersNote].compactMap { $0 } + card.sections.flatMap(\.blocks).flatMap(Self.lines)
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

    /// US-77 AC20 (Brad 2026-12-11): the four buttons carry fixed labels. Each is a static of a type that takes no
    /// record, and My health draws them from `byTopic`, so every reader sees the same words.
    func testTheFourLabelsAreFixed_US77_AC20() {
        let labels = ["weight-sugar": "Lower weight & blood sugar (diet, GLP-1s & more)", "protein": "How much protein do I need?",
                      "apob": "Lower ApoB & cholesterol (diet, statins & more)", "blood-pressure": "Lower blood pressure (lifestyle, medicines & more)"]
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: QuestionCard.all.map { ($0.id, $0.label) }), labels)
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: QuestionCard.byTopic.values.joined().map { ($0.id, $0.label) }), labels)
    }

    /// Brad 2026-12-11: an open guide keeps its question as its title, apart from the button's label; protein's
    /// label is its question.
    func testEachGuideIsTitledByItsQuestion() {
        let titles = ["weight-sugar": "How do I lower my weight and blood sugar?", "protein": "How much protein do I need?",
                      "apob": "How do I lower my ApoB?", "blood-pressure": "How do I lower my blood pressure?"]
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: QuestionCard.all.map { ($0.id, $0.title) }), titles)
        XCTAssertEqual(QuestionCard.protein.title, QuestionCard.protein.label)
    }

    /// Brad 2026-12-11: weight, ApoB and blood pressure open with "What numbers to look at"; protein has none. Each
    /// line is a static of the card (scripts/question-card-numbers.test.ts holds each to its source), and a line that
    /// moved up from a section is not repeated below.
    func testThreeCardsOpenWithTheirNumbers() {
        XCTAssertEqual(QuestionCard.numbersTitle, "What numbers to look at")
        XCTAssertEqual(QuestionCard.all.filter { !$0.numbers.isEmpty }.map(\.id), ["weight-sugar", "apob", "blood-pressure"])
        for card in QuestionCard.all {
            let below = Set(card.sections.flatMap(\.blocks).flatMap(Self.lines))
            XCTAssertTrue(below.isDisjoint(with: card.numbers.flatMap(\.lines) + [card.numbersNote].compactMap { $0 }), "\(card.id): a callout line also sits in a section")
            XCTAssertFalse(card.numbers.contains { $0.lines.isEmpty }, "\(card.id): an empty group")
        }
        // The weight card's ranges sit under the My health measure names; the licence and diagnosis lines follow
        // ungrouped. ApoB and blood pressure are one ungrouped run each.
        XCTAssertEqual(QuestionCard.weightAndSugar.numbers.map(\.label), ["BMI", "HbA1c", nil])
        XCTAssertEqual(QuestionCard.weightAndSugar.numbers.map(\.lines.count), [3, 3, 1])
        XCTAssertEqual(QuestionCard.apoB.numbers.map(\.label), ["ApoB", "LDL cholesterol"])
        XCTAssertEqual(QuestionCard.apoB.numbers.map(\.lines.count), [1, 1])
        XCTAssertEqual(QuestionCard.bloodPressure.numbers.map(\.label), [nil])
        // Only the weight card closes its box with a note, drawn last.
        XCTAssertEqual(QuestionCard.all.compactMap(\.numbersNote), ["A range is not a diagnosis. Your doctor confirms one."])
        XCTAssertNotNil(QuestionCard.weightAndSugar.numbersNote)
    }

    /// Each topic's grouped card on My health (MyDataView reads `byTopic`): Blood pressure lists its card (Brad
    /// 2026-12-10), Cholesterol shows ApoB alone, and every card has a topic.
    func testEachTopicListsItsCards() {
        XCTAssertEqual(QuestionCard.byTopic[.bloodPressure]?.map(\.id), ["blood-pressure"])
        XCTAssertEqual(QuestionCard.byTopic[.cholesterol]?.map(\.id), ["apob"])
        XCTAssertEqual(QuestionCard.byTopic[.weight]?.map(\.id), ["weight-sugar", "protein"])
        XCTAssertEqual(Set(QuestionCard.byTopic.values.joined().map(\.id)), Set(QuestionCard.all.map(\.id)))
    }

    func testWeightCardIsFoodExerciseThenTheMedicineOrder() {
        let card = QuestionCard.weightAndSugar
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

    func testApoBCardKeepsTheStatinOrder() {
        let order = Self.steps(.apoB, "Medicines")
        XCTAssertEqual(order.count, 4)
        for (step, start) in zip(order, ["A low-dose statin", "Ezetimibe", "A higher statin dose", "A PCSK9 inhibitor"]) {
            XCTAssertTrue(step.hasPrefix(start), step)
        }
        XCTAssertEqual(Self.steps(.apoB, "If a statin is not tolerated").map { String($0.prefix(8)) }, ["A PCSK9 ", "Ezetimib", "Bempedoi"])
    }

    /// US-07 AC14, US-77: the ApoB card keeps the ruled pregnancy words of the medicine cards, lower case after the
    /// colon (Brad's approved wording, 10 Dec), and Dr Brad's ApoB aim beside the guideline goals.
    func testApoBCardKeepsThePregnancyWords_US07_AC14() {
        let good = QuestionCard.apoB.sections.first { $0.heading == "Good to know" }?.blocks.flatMap(Self.lines) ?? []
        XCTAssertTrue(good.contains("The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor."))
        XCTAssertTrue(good.contains("Bempedoic acid: not recommended in pregnancy; talk to your doctor if you are pregnant or planning to be."))
        XCTAssertTrue(good.contains("Ezetimibe and PCSK9 inhibitors: not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be."))
        // The ApoB goals line moved up into the card's numbers callout (Brad 2026-12-11), word for word.
        XCTAssertEqual(QuestionCard.apoB.numbers.first?.lines.first, "Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L).")
    }
}
