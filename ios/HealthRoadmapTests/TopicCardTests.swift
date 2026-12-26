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

    func testAPlainTipShowsItsWholeTextAndItsProduct_US73_AC26() throws {
        let read = { (extra: String) in
            try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"cool","category":"c","priority":"info","title":"Keep your bedroom cool","description":"Around 18 to 20 °C."\#(extra)}"#.utf8))
        }
        let height = { (tip: Suggestion) in
            UIHostingController(rootView: SuggestionRow(suggestion: tip, dismiss: nil)).sizeThatFits(in: CGSize(width: 343, height: 1000)).height
        }
        let (closed, plain) = (try read(""), try read(#","plain":true"#))
        XCTAssertNil(SuggestionRow(suggestion: closed, dismiss: nil).line)
        XCTAssertEqual(SuggestionRow(suggestion: plain, dismiss: nil).line, plain.description)
        XCTAssertGreaterThan(height(plain), height(closed) + 10)
        XCTAssertGreaterThan(height(try read(#","plain":true,"link":"https://example.com/p""#)), height(plain) + 10, "its link")
        XCTAssertGreaterThan(height(try read(#","plain":true,"ingredients":["One","Two"]"#)), height(plain) + 25, "its ingredients")
    }

    func testATipWithAReasonOpensWhateverPlainSays_US73_AC26() throws {
        let row = { (extra: String) in
            SuggestionRow(suggestion: try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"a","category":"c","priority":"info","title":"T","description":"D","plain":true\#(extra)}"#.utf8)), dismiss: nil)
        }
        XCTAssertTrue(try row("").plain)
        for evidence in [#","reason":"Why""#, #","guidelines":["A guideline"]"#, #","references":[{"label":"A study","url":"https://example.org/a"}]"#] {
            let tip = try row(evidence)
            XCTAssertFalse(tip.plain, "\(evidence): it opens")
            XCTAssertNil(tip.line, "\(evidence): its text waits inside")
        }
    }

    private struct Held: View {
        let live: Bool
        let seen: (UUID, Bool) -> Void
        @State private var id = UUID()

        var body: some View {
            Color.clear.onAppear { seen(id, live) }.onChange(of: live) { seen(id, live) }
        }
    }

    /// An open suggestion is @State in the topic, so the topic must stay one view.
    func testATopicStaysOneViewWhenAppleHealthRowsArriveAndLeave_US73_AC27() async throws {
        let now = Date(timeIntervalSince1970: 1_792_900_000)
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let store = FakeLiveStore(due: false)
        store.fill(now: now)
        let live = LiveHealth(store: store, now: { now }, calendar: utc)
        var seen: [(id: UUID, live: Bool)] = []
        let topic = LiveCardsSection(metrics: HealthTopic.sleep.liveMetrics, keepsReconnect: false, hasCards: true, open: { _ in }) { rows in
            Held(live: rows != nil) { seen.append(($0, $1)) }
        }
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        window.rootViewController = UIHostingController(rootView: topic.environment(live))
        window.isHidden = false
        defer { window.isHidden = true }
        let settle = { (count: Int) in
            for _ in 0..<200 where seen.count < count { try await Task.sleep(for: .milliseconds(10)) }
        }
        try await settle(1)
        await live.refresh()
        try await settle(2)
        await live.forget()
        try await settle(3)
        XCTAssertEqual(seen.map(\.live), [false, true, false])
        XCTAssertEqual(Set(seen.map(\.id)).count, 1, "an open suggestion stays open")
    }

    func testTheEnginesShortTipsArePlainAndItsLinksComeLast_US73_AC27() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Topic cards \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        try Data(DemoSample.json.utf8).write(to: folder.appending(path: "health-roadmap.json"))
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        let page = HealthPage(store)
        let tips = page[.sleep].cards.flatMap(\.suggestions)
        XCTAssertTrue(tips.contains { $0.plain == true })
        for tip in tips where tip.plain == true { XCTAssertNil(tip.reason, tip.id) }
        for (topic, placed) in page.questions {
            XCTAssertFalse(placed.last.isEmpty, "\(topic)")
            XCTAssertTrue((placed.underRows + placed.amongCards).isEmpty, "\(topic)")
        }
        XCTAssertEqual(Set(page.questions.keys), [.weight, .bloodPressure, .cholesterol])
    }

    func testAtTheLargestTextANumberDropsItsUnitBelowAndIsNotCut_US73_AC27() {
        let height = { (value: String, unit: String) in
            UIHostingController(rootView: CardValue(value: value, unit: unit).environment(\.dynamicTypeSize, .accessibility5))
                .sizeThatFits(in: CGSize(width: 390 - 2 * 16 - 2 * 20 - 12, height: 2000)).height
        }
        XCTAssertGreaterThan(height("13,345", "steps"), height("13,345", "") + 30)
        XCTAssertEqual(height("58", "bpm"), height("58", ""), accuracy: 5, "one line while it fits")
    }

    private func heading(_ width: CGFloat, _ size: DynamicTypeSize) -> CGFloat {
        UIHostingController(rootView: TopicHeading(SectionTitle(title: "Weight & blood sugar", symbol: "scalemass.fill", tint: .purple), anchor: "a") {
            Button("Upload labs") {}.frame(minHeight: 44)
        }.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: width - 2 * 16 - 2 * 20, height: 2000)).height
    }

    /// Upload labs is a 44-point target beside its title, and drops below it when room runs out.
    func testTheHeadingIsOneStripUntilRoomRunsOut_US73_AC27() {
        XCTAssertEqual(heading(390, .large), 44, accuracy: 1)
        XCTAssertGreaterThan(heading(390, .accessibility5), 88)
    }

    func testOnA375PointPhoneUploadLabsSitsUnderAWholeTitle_US73_AC27() {
        let title = UIHostingController(rootView: SectionTitle(title: "Weight & blood sugar", symbol: "scalemass.fill", tint: .purple)
            .labelStyle(TopicTitleStyle()).font(.title3.weight(.semibold)).fixedSize()).sizeThatFits(in: CGSize(width: 1000, height: 1000))
        XCTAssertLessThan(title.width, 375 - 2 * 16 - 2 * 20, "the title keeps one line")
        XCTAssertEqual(heading(375, .large), title.height + 44 + 8, accuracy: 1)
    }

    private func width(_ view: some View, _ size: DynamicTypeSize) -> CGFloat {
        UIHostingController(rootView: view.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: 1000, height: 1000)).width
    }

    func testEverySymbolFitsOneFrame_US73_AC27() {
        for scale in [1.0, 3.2] {
            for topic in HealthTopic.allCases {
                XCTAssertLessThanOrEqual(width(topic.style.symbol.font(TopicTitleStyle.font(scale)), .large), TopicTitleStyle.frame(scale) + 0.5, "\(topic) \(scale)")
            }
        }
        for size in [DynamicTypeSize.large, .accessibility5] {
            let widths = HealthTopic.allCases.map { topic in
                width(SectionTitle(title: "Skin", symbol: topic.style.symbol, tint: topic.style.tint).labelStyle(TopicTitleStyle()).font(.title3.weight(.semibold)), size)
            }
            XCTAssertEqual(Set(widths).count, 1, "\(size): every title starts at one place")
        }
    }
}
