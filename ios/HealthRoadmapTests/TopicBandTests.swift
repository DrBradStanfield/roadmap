import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-73 AC28: separate white cards, each topic on its own colour, edge to edge.
@MainActor
final class TopicBandTests: XCTestCase {
    private func demoPage() throws -> HealthPage {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Topic bands \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        try Data(DemoSample.json.utf8).write(to: folder.appending(path: "health-roadmap.json"))
        return HealthPage(try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test"))
    }

    private let modes = [UIUserInterfaceStyle.light, .dark].map { UITraitCollection(userInterfaceStyle: $0) }

    private func drawn(_ color: Color, _ mode: UITraitCollection) -> UIColor { UIColor(color).resolvedColor(with: mode) }

    func testEveryTopicsColourIsTheEnginesInLightAndDark_US73_AC28() throws {
        let page = try demoPage()
        for topic in HealthTopic.allCases {
            let band = try XCTUnwrap(page.labels[topic.rawValue]?.band, "\(topic): the bundled engine sends one")
            let sent = try XCTUnwrap(Color(band), "\(topic): it reads")
            for mode in modes {
                XCTAssertEqual(drawn(page.band(topic), mode), drawn(sent, mode), "\(topic)")
                XCTAssertNotEqual(drawn(page.band(topic), mode), UIColor.secondarySystemGroupedBackground.resolvedColor(with: mode), "\(topic): a card shows on it")
            }
        }
        XCTAssertNotEqual(page.band(.weight), page.band(.sleep))
    }

    func testABandIsTwoHexColoursOrNothing_US73_AC28() throws {
        let read = try XCTUnwrap(Color(TopicBand(light: "#FF8000", dark: "#0080ff")))
        XCTAssertEqual(drawn(read, modes[0]), UIColor(red: 1, green: 128 / 255, blue: 0, alpha: 1))
        XCTAssertEqual(drawn(read, modes[1]), UIColor(red: 0, green: 128 / 255, blue: 1, alpha: 1))
        for bad in ["", "FF8000", "#FF800", "#FF80000", "#GG8000", "#-F8000", "#+F8000", "orange"] {
            XCTAssertNil(Color(TopicBand(light: bad, dark: "#000000")), bad)
            XCTAssertNil(Color(TopicBand(light: "#FFFFFF", dark: bad)), bad)
        }
    }

    func testWithoutAColourATopicSitsOnThePage_US73_AC28() {
        let page = HealthPage(data: nil, plan: nil, layout: nil, whtr: nil)
        for topic in HealthTopic.allCases {
            for mode in modes { XCTAssertEqual(drawn(page.band(topic), mode), UIColor.systemGroupedBackground.resolvedColor(with: mode), "\(topic)") }
        }
    }

    func testAnEnginesAnswerWithoutABandStillReads_US73_AC28() throws {
        let label = try JSONDecoder().decode(TopicLabel.self, from: Data(#"{"topic":"skin","title":"Skin","shortcut":"Skin"}"#.utf8))
        XCTAssertNil(label.band)
        XCTAssertNil(label.tint)
        let old = HealthPage(data: nil, plan: nil, layout: nil, whtr: nil)
        for topic in HealthTopic.allCases {
            for mode in modes { XCTAssertEqual(drawn(old.tint(topic), mode), drawn(topic.style.tint.softInDark, mode), "\(topic): the app's own tint") }
        }
    }

    func testEverySymbolIsTheEnginesTintAndShowsOnItsBand_US73_AC28() throws {
        let page = try demoPage()
        for topic in HealthTopic.allCases {
            let sent = try XCTUnwrap(page.labels[topic.rawValue]?.tint.flatMap(Color.init(_:)), "\(topic): the bundled engine sends one")
            for mode in modes {
                XCTAssertEqual(drawn(page.title(topic).tint, mode), drawn(sent, mode), "\(topic)")
                XCTAssertGreaterThanOrEqual(UIColor.contrast(drawn(sent, mode), drawn(page.band(topic), mode)), 3, "\(topic) \(mode.userInterfaceStyle.rawValue)")
            }
        }
    }

    func testACardDrawsItsCategoryAndPriorityBadgeOnce_US60_AC9() throws {
        let card = { (priority: String, count: Int) in
            PlanCard(category: "nutrition", priority: priority, suggestions: try (0..<count).map {
                try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"s\#($0)","category":"nutrition","priority":"\#(priority)","title":"T","description":"D"}"#.utf8))
            })
        }
        let heading = { (count: Int) in
            let height = { (priority: String) in
                UIHostingController(rootView: PlanCardView(card: try card(priority, count))).sizeThatFits(in: CGSize(width: 343, height: 4000)).height
            }
            return try height("attention") - height("info")
        }
        XCTAssertEqual(try card("attention", 2).badge, "Next step")
        XCTAssertNil(try card("attention", 1).badge, "one suggestion has no heading")
        XCTAssertNil(try card("info", 4).badge)
        XCTAssertGreaterThan(try heading(2), 20)
        XCTAssertEqual(try heading(4), try heading(2), accuracy: 1, "once, however many suggestions")
    }

    func testARowsPlaceShapesItsPartOfTheCard_US73_AC28() throws {
        XCTAssertEqual((0..<1).map { BandRow($0, of: 1) }, [.whole])
        XCTAssertEqual((0..<2).map { BandRow($0, of: 2) }, [.top, .bottom])
        XCTAssertEqual((0..<4).map { BandRow($0, of: 4) }, [.top, .middle, .middle, .bottom])
        XCTAssertNil(BandRow.bare.shape, "straight on the colour")
        let radius = RoundedRectangle.cardShape.cornerSize.width
        for (part, above, below, hairline) in [(BandRow.whole, true, true, false), (.top, true, false, true), (.middle, false, false, true), (.bottom, false, true, false)] {
            let corners = try XCTUnwrap(part.shape).cornerRadii
            XCTAssertEqual([corners.topLeading, corners.topTrailing], above ? [radius, radius] : [0, 0], "\(part)")
            XCTAssertEqual([corners.bottomLeading, corners.bottomTrailing], below ? [radius, radius] : [0, 0], "\(part)")
            XCTAssertEqual(part.gaps.above > 0, above, "\(part): no gap inside a card")
            XCTAssertEqual(part.gaps.below > 0, below, "\(part): no gap inside a card")
            XCTAssertEqual(part.hairline, hairline, "\(part)")
        }
    }

    /// Drawn in a real List: its row backgrounds do not inherit a row's environment by themselves.
    func testTheColourReachesTheEdgeAndMeetsTheNext_US73_AC28() async throws {
        let (first, second) = (UIColor(red: 1, green: 0, blue: 0, alpha: 1), UIColor(red: 0, green: 0, blue: 1, alpha: 1))
        let topic = { (color: UIColor) in
            Group {
                Text("Heading").bandRow(.bare)
                ForEach(0..<3) { Text("Row \($0)").frame(height: 41.3).bandRow(BandRow($0, of: 3)) }
                Text("Alone").frame(height: 40).bandRow(.whole)
            }
            .environment(\.topicBand, Color(color))
        }
        let list = List { topic(first); topic(second) }
            .listStyle(.plain).listSectionSpacing(0).environment(\.defaultMinListRowHeight, 0).scrollContentBackground(.hidden).background(.green)
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        window.rootViewController = UIHostingController(rootView: list.ignoresSafeArea())
        window.isHidden = false
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(500))
        // At the screen's own scale: a smaller one blends the page into every row's edge.
        let image = try XCTUnwrap(UIGraphicsImageRenderer(size: window.bounds.size).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }.cgImage)
        let (width, height) = (image.width, image.height)
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        for x in [1, width - 2] {
            let column = (0..<height).map { y in
                let at = (y * width + x) * 4
                let (red, green, blue) = (pixels[at], pixels[at + 1], pixels[at + 2])
                return green > max(red, blue) ? "page" : red > blue ? "first" : "second"
            }
            let runs = column.reduce(into: [String]()) { if $0.last != $1 { $0.append($1) } }
            XCTAssertEqual(runs.filter { $0 != "page" }, ["first", "second"], "x \(x)")
            XCTAssertFalse(zip(runs, runs.dropFirst()).contains { $0 == "first" && $1 == "page" }, "x \(x): no page between two colours")
        }
    }

    func testWordsOnABandKeepTheirContrast_US73_AC28() throws {
        let page = try demoPage()
        for mode in modes {
            XCTAssertGreaterThanOrEqual(UIColor.contrast(drawn(.status(nil), mode), UIColor.secondarySystemGroupedBackground.resolvedColor(with: mode)), 4.5, "a label in a card")
            for topic in HealthTopic.allCases {
                let band = drawn(page.band(topic), mode)
                let uploads = topic.uploadLabsEvent == nil ? [] : [Color.accentColor]
                for words in [Color.status(nil), Color(.label)] + uploads {
                    XCTAssertGreaterThanOrEqual(UIColor.contrast(drawn(words, mode), band), 4.5, "\(topic) \(mode.userInterfaceStyle.rawValue) \(words)")
                }
            }
        }
    }

    func testCholesterolHasItsOwnSymbol_US73_AC28() {
        let (cholesterol, blood) = (HealthTopic.cholesterol.style, HealthTopic.bloodTests.style)
        XCTAssertNotEqual(cholesterol.symbol, blood.symbol)
        XCTAssertEqual(cholesterol.symbol, .artery)
        XCTAssertEqual(blood.symbol, "drop.fill")
        for us in [true, false] {
            XCTAssertEqual(WelcomeStory.Sample.rows(us: us).first { $0.label == "LDL" }?.symbol, .artery)
        }
    }

    func testTheArteryGrowsWithTextAndItsDepositStaysInside_US73_AC28() {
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
    func testATopicStaysOneViewWhenAppleHealthRowsArriveAndLeave_US73_AC28() async throws {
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

    func testTheEnginesShortTipsArePlain_US73_AC26() throws {
        let tips = try demoPage()[.sleep].cards.flatMap(\.suggestions)
        XCTAssertTrue(tips.contains { $0.plain == true })
        for tip in tips where tip.plain == true { XCTAssertNil(tip.reason, tip.id) }
    }

    func testAtTheLargestTextANumberDropsItsUnitBelowAndIsNotCut_US73_AC28() {
        let height = { (value: String, unit: String) in
            UIHostingController(rootView: CardValue(value: value, unit: unit).environment(\.dynamicTypeSize, .accessibility5))
                .sizeThatFits(in: CGSize(width: 390 - 2 * 16 - 2 * 16 - 12, height: 2000)).height
        }
        XCTAssertGreaterThan(height("13,345", "steps"), height("13,345", "") + 30)
        XCTAssertEqual(height("58", "bpm"), height("58", ""), accuracy: 5, "one line while it fits")
    }

    private func heading(_ width: CGFloat, _ size: DynamicTypeSize) -> CGFloat {
        UIHostingController(rootView: TopicHeading(SectionTitle(title: "Weight & blood sugar", symbol: "scalemass.fill", tint: .purple), anchor: "a") {
            Button("Upload labs") {}.frame(minHeight: 44)
        }.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: width - 2 * 16 - 2 * 4, height: 2000)).height - TopicHeading<EmptyView>.rowTop
    }

    /// Upload labs is a 44-point target beside its title, and drops below it when room runs out.
    func testTheHeadingIsOneLineUntilRoomRunsOut_US73_AC28() {
        XCTAssertEqual(heading(390, .large), 44, accuracy: 1)
        XCTAssertGreaterThan(heading(390, .accessibility5), 88)
    }

    func testOnA320PointPhoneUploadLabsSitsUnderAWholeTitle_US73_AC28() {
        let title = UIHostingController(rootView: SectionTitle(title: "Weight & blood sugar", symbol: "scalemass.fill", tint: .purple)
            .labelStyle(TopicTitleStyle()).font(.title3.weight(.semibold)).fixedSize()).sizeThatFits(in: CGSize(width: 1000, height: 1000))
        XCTAssertLessThan(title.width, 320 - 2 * 16 - 2 * 4, "the title keeps one line")
        XCTAssertEqual(heading(320, .large), title.height + 44 + 8, accuracy: 1)
    }

    private func width(_ view: some View, _ size: DynamicTypeSize) -> CGFloat {
        UIHostingController(rootView: view.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: 1000, height: 1000)).width
    }

    func testEverySymbolFitsOneFrame_US73_AC28() {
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
