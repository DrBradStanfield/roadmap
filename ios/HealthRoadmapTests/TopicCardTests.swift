import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-73 AC27 (iPhone half): each topic on My health is one card.
@MainActor
final class TopicCardTests: XCTestCase {
    private func suggestion(_ id: String, priority: String = "info") throws -> Suggestion {
        try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"\#(id)","category":"c","priority":"\#(priority)","title":"T \#(id)","description":"Around 18 to 20 °C."}"#.utf8))
    }

    private func page(_ topics: [String], questions: String = "{}") throws -> HealthPage {
        let sections = topics.map { #"{"topic":"\#($0)","cards":[{"category":"c","priority":"info","suggestions":[{"id":"\#($0)-1","category":"c","priority":"info","title":"T","description":"D"}]}]}"# }
        let layout = try JSONDecoder().decode(TopicLayout.self, from: Data(#"{"sections":[\#(sections.joined(separator: ","))],"medications":[],"screenings":[]}"#.utf8))
        let cards = try JSONDecoder().decode(QuestionCards.self, from: Data(#"{"cards":[{"id":"q","label":"L","lead":"P","sections":[],"sources":[]}],"topics":\#(questions)}"#.utf8))
        return HealthPage(data: nil, plan: .planned(tiles: [], sections: []), layout: layout, whtr: nil, questions: cards)
    }

    func testCholesterolHasItsOwnSymbol_US73_AC27() throws {
        let (cholesterol, blood) = (HealthTopic.cholesterol.style, HealthTopic.bloodTests.style)
        XCTAssertNotEqual(cholesterol.symbol, blood.symbol)
        XCTAssertEqual(cholesterol.symbol, .artery)
        XCTAssertEqual(blood.symbol, "drop.fill")
        for us in [true, false] {
            XCTAssertEqual(WelcomeStory.Sample.rows(us: us).first { $0.label == "LDL" }?.symbol, .artery)
        }
        for mode in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: mode)
            let drawn = UIColor(cholesterol.tint.softInDark).resolvedColor(with: traits)
            XCTAssertGreaterThanOrEqual(UIColor.contrast(drawn, .secondarySystemGroupedBackground.resolvedColor(with: traits)), 3)
        }
    }

    func testTheArteryGrowsWithTextAndItsDepositStaysInside_US73_AC27() {
        let height = { (size: DynamicTypeSize) in
            UIHostingController(rootView: HealthSymbol.artery.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: 400, height: 400)).height
        }
        XCTAssertGreaterThan(height(.accessibility5), height(.large) * 1.5)
        let deposit = ArteryShape.deposit
        XCTAssertFalse(deposit.isEmpty)
        for x in stride(from: 0.0, through: 24, by: 0.5) {
            for y in stride(from: 0.0, through: 24, by: 0.5) where hypot(x - 12, y - 12) > 7.7 {
                XCTAssertFalse(deposit.contains(CGPoint(x: x, y: y)), "\(x), \(y)")
            }
        }
        XCTAssertTrue(deposit.contains(CGPoint(x: 12, y: 17)), "the deposit lies on the floor")
        XCTAssertFalse(deposit.contains(CGPoint(x: 12, y: 8)), "the channel above stays open")
    }

    func testARedSymbolNeverTintsItsStrip_US73_AC27() {
        for topic in HealthTopic.allCases {
            let title = SectionTitle(title: "", symbol: topic.style.symbol, tint: topic.style.tint)
            let red = [.bloodPressure, .bloodTests].contains(topic)
            XCTAssertEqual(title.tint == .red, red, "\(topic): its symbol keeps its colour")
            XCTAssertEqual(title.strip, red ? .gray : topic.style.tint, "\(topic)")
        }
    }

    func testTheSuggestionsLabelNeedsSomethingElseInTheCard_US73_AC27() throws {
        let page = try page(HealthTopic.allCases.map(\.rawValue))
        for topic in [HealthTopic.weight, .bloodPressure, .cholesterol, .screening, .bloodTests] {
            XCTAssertTrue(page.labelsSuggestions(topic), "\(topic) always holds rows")
        }
        for topic in [HealthTopic.sleep, .fitness, .skin, .other] {
            XCTAssertFalse(page.labelsSuggestions(topic), "\(topic): suggestions alone")
        }
        XCTAssertTrue(page.labelsSuggestions(.sleep, live: true), "Apple Health rows")
        let read = try self.page(["skin"], questions: #"{"skin":{"underRows":[],"amongCards":[],"cardsAbove":0,"last":["q"]}}"#)
        XCTAssertTrue(read.labelsSuggestions(.skin), "a reading link")
        XCTAssertFalse(read.labelsSuggestions(.weight), "no suggestions, no label")
    }

    func testARunOfCardsIsPlainRowsWithItsBadgeOnce_US73_AC27() throws {
        let urgent = PlanCard(category: "c", priority: "attention", suggestions: [try suggestion("a", priority: "attention"), try suggestion("b", priority: "attention")])
        let info = PlanCard(category: "d", priority: "info", suggestions: [try suggestion("e"), try suggestion("f")])
        let single = PlanCard(category: "g", priority: "attention", suggestions: [try suggestion("h", priority: "attention")])
        let rows = PlanCard.rows([urgent, info, single])
        XCTAssertEqual(rows.map(\.id), ["card.a", "card.b", "card.e", "card.f", "card.h"])
        XCTAssertEqual(rows.map(\.badge), ["attention", nil, nil, nil, nil])
        XCTAssertEqual(rows.first?.id, urgent.anchor, "tour tip 2's scroll id")
    }

    func testAPlainTipShowsItsWholeText_US73_AC27() throws {
        let tip = try suggestion("cool")
        XCTAssertNil(SuggestionRow(suggestion: tip, dismiss: nil).line)
        XCTAssertEqual(SuggestionRow(suggestion: tip, dismiss: nil, plain: true).line, tip.description)
        let height = { (plain: Bool) in
            UIHostingController(rootView: SuggestionRow(suggestion: tip, dismiss: nil, plain: plain)).sizeThatFits(in: CGSize(width: 343, height: 1000)).height
        }
        XCTAssertGreaterThan(height(true), height(false) + 10)
    }

    /// Upload labs is a 44-point target beside its title, and drops below it when room runs out.
    func testTheHeadingIsOneStripUntilRoomRunsOut_US73_AC27() {
        let height = { (size: DynamicTypeSize) in
            UIHostingController(rootView: TopicHeading(SectionTitle(title: "Weight & blood sugar", symbol: "scalemass.fill", tint: .purple), anchor: "a") {
                Button("Upload labs") {}.frame(minHeight: 44)
            }.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: 390 - 2 * 16 - 2 * 20, height: 2000)).height
        }
        XCTAssertEqual(height(.large), 44, accuracy: 1)
        XCTAssertGreaterThan(height(.accessibility5), 88)
    }
}
