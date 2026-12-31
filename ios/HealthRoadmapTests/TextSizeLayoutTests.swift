import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class TextSizeLayoutTests: XCTestCase {
    private let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge
    private let phone = CGSize(width: 402, height: 874)

    private func measure(_ view: some View, at category: UIContentSizeCategory, width: CGFloat? = nil) throws -> CGSize {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: phone)
        window.traitOverrides.preferredContentSizeCategory = category
        let host = UIHostingController(rootView: view.fixedSize(horizontal: false, vertical: true))
        host.safeAreaRegions = []
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        return host.sizeThatFits(in: CGSize(width: width ?? .greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
    }

    func testTheQuestionBoxIsTwoLinesAtTheLargestSize_US52_AC6e() throws {
        let long = String(repeating: "How much protein should I eat on a training day? ", count: 4)
        // The composer reserves 100 points for padding and Send.
        let width = phone.width - 100
        let emptyLargest = try measure(QuestionHost(draft: ""), at: largest, width: width).height
        let longLargest = try measure(QuestionHost(draft: long), at: largest, width: width).height
        let emptyDefault = try measure(QuestionHost(draft: ""), at: .large, width: width).height
        let longDefault = try measure(QuestionHost(draft: long), at: .large, width: width).height

        XCTAssertEqual(longLargest, emptyLargest, accuracy: 1, "the box keeps two lines, empty or full")
        XCTAssertLessThan(longLargest, phone.height / 5, "a long question never fills the screen")
        XCTAssertGreaterThan(longDefault, emptyDefault * 3, "at the default size it grows to five lines")
    }

    func testASourceIconNeverTouchesItsWordsAtTheLargestSize_US52_AC10b() throws {
        let detail = "A PDF, photo, ZIP or folder"
        let row = try measure(SourceRow(title: "Files", symbol: "folder", detail: detail), at: largest).width
        let icon = try measure(Image(systemName: "folder").font(.title3), at: largest).width
        let words = try measure(Text(detail).font(.footnote), at: largest).width
        XCTAssertGreaterThanOrEqual(row, icon + 14 + words - 1)
    }

    // Insets include the status bar and home indicator, in points.
    private let screens: [(name: String, size: CGSize, insets: CGFloat)] = [
        ("SE", CGSize(width: 375, height: 667), 20), ("17e", CGSize(width: 390, height: 844), 47 + 34),
    ]
    private let sizes: [UIContentSizeCategory] = [.large, .extraLarge, .extraExtraLarge, .extraExtraExtraLarge,
                                                  .accessibilityMedium, .accessibilityExtraLarge, .accessibilityExtraExtraExtraLarge]

    @available(iOS 18.0, *)
    private func drawnTexts(in view: some View, at category: UIContentSizeCategory, screen: CGSize, weight: UILegibilityWeight? = nil) throws -> TruncationProbe.Log {
        try drawnTexts([(view, category, screen)], weight: weight)[0]
    }

    @available(iOS 18.0, *)
    private func drawnTexts<V: View>(_ cases: [(view: V, category: UIContentSizeCategory, screen: CGSize)], weight: UILegibilityWeight? = nil) throws -> [TruncationProbe.Log] {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let shown = cases.map { view, category, screen in
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(origin: .zero, size: screen)
            window.traitOverrides.preferredContentSizeCategory = category
            if let weight { window.traitOverrides.legibilityWeight = weight }
            let probe = TruncationProbe()
            window.rootViewController = UIHostingController(rootView: view.textRenderer(probe))
            window.makeKeyAndVisible()
            return (window, probe)
        }
        defer { for (window, _) in shown { window.isHidden = true } }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 3))
        // Switching to dark mode makes SwiftUI redraw the settled text.
        for (window, probe) in shown {
            probe.log.reset()
            window.traitOverrides.userInterfaceStyle = .dark
        }
        // A slow Mac draws later. The half second starts once every window has drawn again.
        let deadline = Date.now + 20
        while shown.contains(where: { $0.1.log.drawn == 0 }), .now < deadline { RunLoop.main.run(until: .now + 0.05) }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.5))
        return shown.map(\.1.log)
    }

    func testTheChatEditBannersNeverCutTheirWords_US67_AC3() async throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let folder = FileManager.default.temporaryDirectory.appending(path: "Banner Text \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        let edits = ChatEdits(store: store)
        let proposals = #"[{"kind":"medication","medicationKey":"statin","drugName":"atorvastatin","doseValue":20,"doseUnit":"mg"},{"kind":"field","field":"weightKg","displayValue":84,"unitSystem":"si","date":null},{"kind":"profile","sex":null,"heightCm":181}]"#
        await edits.take(try JSONDecoder().decode(OpaqueJSON.self, from: Data(proposals.utf8)), asked: store.mark, today: "2026-11-02")
        XCTAssertNotNil(edits.saved)
        XCTAssertNotNil(edits.review)
        let chat = ScrollView { ChatEditBanners(edits: edits).padding() }
        let se = screens[0]
        let texts = try drawnTexts(in: chat, at: largest, screen: se.size)
        XCTAssertGreaterThan(texts.drawn, 5, "the banners drew their words")
        XCTAssertEqual(texts.cut, 0, "no words end in …")
    }

    func testTheAppleHealthPageNeverCutsItsWords_US54_AC8b() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let page = NavigationStack { OnboardingView.healthPage(connecting: false, labResults: true, allow: {}) }
        let cases = screens.flatMap { screen in sizes.map { (screen, $0) } }
        let drawn = try drawnTexts(cases.map { (page, $0.1, $0.0.size) })
        for ((screen, category), texts) in zip(cases, drawn) {
            XCTAssertGreaterThanOrEqual(texts.drawn, 5, "\(screen.name) \(category.rawValue): the page drew its words")
            XCTAssertEqual(texts.cut, 0, "\(screen.name) \(category.rawValue): no words end in …")
        }
    }

    func testAPressureIsNeverCutAtTheLargestSize_US25_AC82() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let page = List { PageHeadline(headline: Headline(title: "Latest", parts: [.init(number: "124/79", unit: "mmHg")], span: "20 Nov")) }
        let texts = try drawnTexts(in: page, at: largest, screen: screens[0].size)
        XCTAssertGreaterThanOrEqual(texts.drawn, 4, "the headline drew its words")
        XCTAssertEqual(texts.cut, 0, "124/79 is whole")
        XCTAssertEqual(texts.lines, 1, "124/79 never breaks across lines")
    }

    func testTheHealthRecordsPageNeverCutsItsWords_US72_AC20() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let names = Array(repeating: "LDL cholesterol · 3 Dec 2026", count: 6)
        let states: [HealthRecordsImport] = [.idle, .asking, .importing, .imported(8, names: names), .upToDate,
                                              .noneAdded, .nothingFound, .failed(HealthRecordsText.failed)]
        let outcomes: [MedicationImport?] = [nil, .idle, .asking, .importing, .imported(3), .updated, .upToDate, .nothingFound, .failed]
        let pages: [HealthRecordsDisplay] = [.unavailable] + states.map { .available($0, .upToDate) } + outcomes.flatMap { [.available(.idle, $0), .available(.imported(8, names: names), $0)] }
        let cases = [screens[0].size, CGSize(width: 320, height: 568)].flatMap { size in pages.map { ($0, size) } }
        let drawn = try drawnTexts(cases.map { page, size in
            (NavigationStack { HealthRecordsList(page: page, finish: {}) {} }, largest, size)
        })
        for ((state, _), texts) in zip(cases, drawn) {
            XCTAssertGreaterThanOrEqual(texts.drawn, 3, "\(state): the page drew its words")
            XCTAssertEqual(texts.cut, 0, "\(state): no words end in …")
        }
    }

    func testUploadAndHealthRecordsPicturesFit_US72_AC20() throws {
        let states: [HealthRecordsImport?] = [nil, .idle, .importing, .imported(1, names: [])]
        for state in states {
            let picture = LabUploadExplainer(healthRecords: state)
            let size = try measure(picture, at: largest, width: 320 - 64)
            XCTAssertLessThanOrEqual(size.width, 256)
            XCTAssertGreaterThan(size.height, 130)
        }
    }

    func testHealthRecordsPictureHoldsAllTicksAfterImport_US72_AC20() {
        for date in [Date(timeIntervalSinceReferenceDate: 0), Date(timeIntervalSinceReferenceDate: 3)] {
            XCTAssertEqual(LabUploadExplainer.progress(at: date, reduceMotion: true, finished: false), 0.62)
            for reduce in [false, true] {
                let end = LabUploadExplainer.progress(at: date, reduceMotion: reduce, finished: true)
                XCTAssertEqual(LabUploadExplainer.landed(at: end), 3)
            }
        }
    }

    func testTheAppleHealthPageKeepsRoomToScrollAboveItsButtons_US54_AC8() throws {
        for screen in screens {
            let room = CGSize(width: screen.size.width, height: screen.size.height - screen.insets)
            for category in [UIContentSizeCategory.accessibilityExtraLarge, .accessibilityExtraExtraExtraLarge] {
                let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
                let window = UIWindow(windowScene: scene)
                window.frame = CGRect(origin: .zero, size: room)
                window.traitOverrides.preferredContentSizeCategory = category
                let host = UIHostingController(rootView: NavigationStack { OnboardingView.healthPage(connecting: false, labResults: true, allow: {}) })
                host.safeAreaRegions = []
                window.rootViewController = host
                window.makeKeyAndVisible()
                defer { window.isHidden = true }
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 1))
                host.view.layoutIfNeeded()
                func scrollViews(in view: UIView) -> [UIScrollView] {
                    (view as? UIScrollView).map { [$0] } ?? [] + view.subviews.flatMap(scrollViews)
                }
                let scroll = try XCTUnwrap(scrollViews(in: host.view).first, "\(screen.name) \(category.rawValue): the page scrolls")
                XCTAssertGreaterThanOrEqual(scroll.frame.height, 120, "\(screen.name) \(category.rawValue): room to scroll above the buttons")
            }
        }
    }

    /// Scaled labels bypass the truncation probe, so measure their widths directly.
    func testEveryAppleHealthTileNameFitsItsTile_US54_AC8b() throws {
        XCTAssertEqual(HealthFillScene.items(labResults: true).count, 8)
        XCTAssertEqual(HealthFillScene.columns(at: .large), 3)
        XCTAssertEqual(HealthFillScene.columns(at: .accessibility5), 1)
        for screen in screens {
            let width = screen.size.width - 48
            let six = try measure(HealthFillScene(), at: largest, width: width)
            XCTAssertGreaterThan(try measure(HealthFillScene(labResults: true), at: largest, width: width).height, six.height)
            for category in sizes + [.accessibilityLarge, .accessibilityExtraExtraLarge] {
                let columns = CGFloat(HealthFillScene.columns(at: DynamicTypeSize(category) ?? .large))
                // The page margins take 48 points.
                let tile = (screen.size.width - 48 - HealthFillScene.spacing * (columns - 1)) / columns
                for item in HealthFillScene.items(labResults: true) {
                    let name = try measure(Text(item.name).font(.caption.weight(.medium)).fixedSize(), at: category).width
                    XCTAssertLessThanOrEqual(name * 0.8, tile, "\(screen.name) \(category.rawValue): \(item.name) fits \(Int(columns)) columns")
                }
            }
        }
    }

    func testTheWelcomeScreenShowsTheStoryOnlyWhereItFits_US54_AC8b() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let cases = screens.flatMap { screen in sizes.map { (screen, $0) } }
        let drawn = try drawnTexts(cases.map { (WelcomeView(sync: nil, start: {}), $0.1, $0.0.size) })
        for ((screen, category), texts) in zip(cases, drawn) {
            // WelcomeView’s margins take 56 points.
            let card = screen.size.width - 56
            let room = CGSize(width: screen.size.width, height: screen.size.height - screen.insets)
            let welcome = WelcomeView(sync: nil, start: {})
            XCTAssertGreaterThan(texts.drawn, 0, "\(screen.name) \(category.rawValue): the screen drew its words")
            XCTAssertEqual(texts.cut, 0, "\(screen.name) \(category.rawValue): no words end in …")
            // The scrolling words take at least five lines. Each story text takes at most three.
            let words = texts.lines > 4
            let needs = try measure(WelcomeStory.needs, at: category)
            let fits = needs.width <= card && needs.height <= WelcomeStory.height
            XCTAssertEqual(words, !fits, "\(screen.name) \(category.rawValue): the story shows only where its \(needs) fits \(card) x 236")
            XCTAssertLessThanOrEqual(try taken(by: welcome, in: room, at: category).height, room.height + 0.5,
                                     "\(screen.name) \(category.rawValue): Get started in view")
        }
    }

    func testMyHealthsTitlePillsAndHeadingsNeverBreakAWord_US25_AC26() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let folder = FileManager.default.temporaryDirectory.appending(path: "My Health Text \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let sample = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        try FileManager.default.copyItem(at: sample, to: folder.appending(path: "health-roadmap.json"))
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let page = MyHealthHost.view(store: store, engine: engine)
        let drawn = HealthPage(store)
        XCTAssertEqual(HealthTopic.allCases.filter { !drawn.title($0).title.isEmpty && !drawn.shortcut($0).isEmpty }, HealthTopic.allCases)
        let words = { (text: String) in text.split(separator: " ").map(String.init) }
        for (screen, texts) in zip(screens, try drawnTexts(screens.map { (page, largest, $0.size) })) {
            XCTAssertGreaterThanOrEqual(texts.drawn, 4, "\(screen.name): the page drew its words (a text that may shrink draws outside the probe, so the pills are measured below)")
            if screen.name == "17e" { XCTAssertEqual(texts.cut, 0, "\(screen.name): no words end in …") }
            let row = screen.size.width - 2 * 20 - 8
            for word in words("My health") {
                let width = try measure(Text(word).font(.largeTitle.bold()).fixedSize(), at: largest).width
                XCTAssertLessThanOrEqual(width, row, "\(screen.name): \(word) fits the title's row")
            }
            for topic in HealthTopic.pills {
                let pill = try measure(Button {} label: { Text(drawn.shortcut(topic)) }.buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).fixedSize(), at: largest).width
                XCTAssertLessThanOrEqual(pill * 0.7, screen.size.width - 2 * 20, "\(screen.name): the \(topic.rawValue) pill fits on one line")
            }
            for topic in HealthTopic.allCases {
                let title = drawn.title(topic)
                let scale = title.title.contains(" ") ? 1 : 0.7
                for (index, word) in words(title.title).enumerated() {
                    let font = Font.title3.weight(.semibold)
                    let width = index == 0 ? try measure(SectionTitle(title: word, symbol: title.symbol, tint: title.tint).labelStyle(TopicTitleStyle()).font(font).fixedSize(), at: largest).width
                        : try measure(Text(word).font(font).fixedSize(), at: largest).width
                    XCTAssertLessThanOrEqual(width * scale, row, "\(screen.name): \(topic.rawValue)'s \(word) fits its heading")
                }
            }
        }
    }

    func testARowsTrendIsDrawnOverItsTitleAndDateLine_US62_AC8a() throws {
        for category in [UIContentSizeCategory.large, .extraExtraExtraLarge] {
            let row = ValueRow(label: "Waist-to-height", value: "0.53", unit: "", day: "2025-02-01",
                               previous: "0.50", trend: [1, 3, 2], tint: .red)
            let drawn = try inkAndRed(row.frame(width: 362), at: category)
            let red = try XCTUnwrap(drawn.red, "\(category.rawValue): the trend is drawn")
            let ink = try XCTUnwrap(drawn.ink, "\(category.rawValue): the words are drawn")
            let redWidth = try XCTUnwrap(drawn.redWidth)
            let (span, inkSpan) = (red.upperBound - red.lowerBound, ink.upperBound - ink.lowerBound)
            let say = "\(category.rawValue): trend \(red), words \(ink)"
            XCTAssertGreaterThanOrEqual(red.lowerBound, ink.lowerBound - 0.5, "\(say): nothing above the title's top")
            XCTAssertLessThanOrEqual(red.upperBound, ink.upperBound + 0.5, "\(say): nothing below the date line")
            XCTAssertEqual((red.lowerBound + red.upperBound) / 2, (ink.lowerBound + ink.upperBound) / 2, accuracy: 2, "\(say): centred on the words")
            XCTAssertLessThanOrEqual(span, 0.8 * redWidth + 3, "\(say): never taller than 0.8 x its width")
            if category == .large { XCTAssertGreaterThanOrEqual(span, inkSpan - 5, "\(say): it spans the title and date line") }
        }
    }

    // Rows of grey or black ink and red, and the red width, in points.
    private func inkAndRed(_ view: some View, at category: UIContentSizeCategory, weight: UILegibilityWeight? = nil) throws -> (ink: ClosedRange<CGFloat>?, red: ClosedRange<CGFloat>?, redWidth: CGFloat?) {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: CGSize(width: phone.width, height: 300))
        window.overrideUserInterfaceStyle = .light
        window.traitOverrides.preferredContentSizeCategory = category
        if let weight { window.traitOverrides.legibilityWeight = weight }
        let host = UIHostingController(rootView: view.fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(.white))
        host.safeAreaRegions = []
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        // The label block is measured after the first layout.
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.5))
        // Wide-colour screens can default to 16 bits. The probe needs one byte per channel.
        let format = UIGraphicsImageRendererFormat(for: window.traitCollection)
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let cg = try XCTUnwrap(image.cgImage)
        XCTAssertEqual(cg.bitsPerComponent, 8, "read as one byte a channel")
        let bytes = try XCTUnwrap(CFDataGetBytePtr(cg.dataProvider?.data))
        let (stride, step) = (cg.bytesPerRow, cg.bitsPerPixel / 8)
        // The red byte is third in BGRA and first in RGBA.
        let r = cg.bitmapInfo.contains(.byteOrder32Little) ? 2 : 0
        var ink: ClosedRange<Int>?, red: ClosedRange<Int>?, redX: ClosedRange<Int>?
        let widen = { (range: ClosedRange<Int>?, at: Int) in range.map { min($0.lowerBound, at)...max($0.upperBound, at) } ?? at...at }
        for y in 0..<cg.height {
            for x in 0..<cg.width {
                let p = (0..<3).map { Int(bytes[y * stride + x * step + $0]) }
                let (rr, g, b) = (p[r], p[1], p[2 - r])
                if rr - max(g, b) > 80 { (red, redX) = (widen(red, y), widen(redX, x)) } else if max(rr, g, b) - min(rr, g, b) < 30, rr < 200 { ink = widen(ink, y) }
            }
        }
        let points = { (range: ClosedRange<Int>?) in range.map { CGFloat($0.lowerBound) / image.scale...CGFloat($0.upperBound + 1) / image.scale } }
        return (points(ink), points(red), points(redX).map { $0.upperBound - $0.lowerBound })
    }

    func testALongWordDropsTheTrendRatherThanBreak_US62_AC8a() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let se = screens[0].size
        let list = { (label: String, value: String, previous: String, unit: String) in
            List { ValueRow(label: label, value: value, unit: unit, day: "2026-07-14", previous: previous, trend: [1, 2, 3], tint: .red) }
                .listStyle(.insetGrouped)
        }
        let long = list("Androstenedione", "4.2", "3.9", "nmol/L"), short = list("Weight", "92.4", "94.1", "kg")
        let texts = try drawnTexts(in: long, at: .extraExtraExtraLarge, screen: se, weight: .regular)
        XCTAssertEqual(texts.cut, 0, "no words end in …")
        XCTAssertEqual(texts.lines, 1, "Androstenedione keeps its line")
        XCTAssertNil(try inkAndRed(long.frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .regular).red, "Androstenedione's trend gives way")
        XCTAssertNotNil(try inkAndRed(short.frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .regular).red, "Weight keeps its trend")
        XCTAssertNotNil(try inkAndRed(long.frame(width: se.width, height: 240), at: .large, weight: .regular).red, "at the default size the trend stays")
    }

    // In this window the bold trait makes the value heavier but leaves the label regular.
    func testBoldTextMeasuresTheLabelBoldBeforeKeepingTheTrend_US62_AC8a() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let se = screens[0].size
        let row = { (label: String) in
            List { ValueRow(label: label, value: "4.2", unit: "ng/mL", day: "2026-07-14", previous: "3.9", trend: [1, 2, 3], tint: .red) }
                .listStyle(.insetGrouped)
        }
        let labels = ["Thyroglobulin", "Testosterone"]
        for (label, texts) in zip(labels, try drawnTexts(labels.map { (row($0), .extraExtraExtraLarge, se) }, weight: .bold)) {
            XCTAssertEqual(texts.cut, 0, "\(label): no words end in …")
            XCTAssertEqual(texts.lines, 1, "bold \(label) keeps its line")
        }
        XCTAssertNil(try inkAndRed(row("Thyroglobulin").frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .bold).red, "bold: the trend gives way")
        XCTAssertNotNil(try inkAndRed(row("Testosterone").frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .bold).red, "bold Testosterone keeps its trend")
        XCTAssertNotNil(try inkAndRed(row("Thyroglobulin").frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .regular).red, "regular: the trend fits")
    }

    func testAWordThatOnlyJustFitsKeepsItsTrendAndItsLine_US62_AC8a() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let se = screens[0].size
        let targets = [nil, "Ref <35"]
        let list = { (target: String?) in
            List { ValueRow(label: "Thyroglobulin", value: "4.2", unit: "ng/mL", day: "2026-07-14", target: target, previous: "3.9", trend: [1, 2, 3], tint: .red) }
                .listStyle(.insetGrouped)
        }
        for (target, texts) in zip(targets, try drawnTexts(targets.map { (list($0), .extraExtraExtraLarge, se) }, weight: .regular)) {
            XCTAssertEqual(texts.cut, 0, "no words end in …")
            XCTAssertEqual(texts.lines, 1, "Thyroglobulin keeps its line (target \(target ?? "none"))")
            XCTAssertNotNil(try inkAndRed(list(target).frame(width: se.width, height: 240), at: .extraExtraExtraLarge, weight: .regular).red, "and its trend")
        }
    }

    private func taken(by view: some View, in room: CGSize, at category: UIContentSizeCategory) throws -> CGSize {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: room)
        window.traitOverrides.preferredContentSizeCategory = category
        let host = UIHostingController(rootView: view)
        host.safeAreaRegions = []
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        // The story's size is read after the first layout.
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.3))
        host.view.layoutIfNeeded()
        return host.sizeThatFits(in: room)
    }

    private let looks: [(name: String, size: CGSize, regular: Bool)] = [("iPhone", CGSize(width: 402, height: 874), false),
                                                                        ("SE", CGSize(width: 375, height: 667), false),
                                                                        ("iPad", CGSize(width: 820, height: 1180), true)]
    private let styles: [UIUserInterfaceStyle] = [.light, .dark]

    private func urgentStore(pressure: (Int, Int) = (185, 125)) throws -> (RecordStore, HealthEngine) {
        let folder = FileManager.default.temporaryDirectory.appending(path: "My Health Banner \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let sample = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: sample)) as? [String: Any])
        let day = String(Date.now.ISO8601Format().prefix(10))
        record["measurements"] = (record["measurements"] as? [[String: Any]] ?? []) + [("systolic_bp", pressure.0), ("diastolic_bp", pressure.1)].map {
            ["source": "manual", "status": "active", "correctsId": NSNull(), "externalId": NSNull(), "id": "banner-\($0.0)",
             "metricType": $0.0, "value": $0.1, "recordedAt": day, "createdAt": "\(day)T08:00:00Z"]
        }
        try JSONSerialization.data(withJSONObject: record).write(to: folder.appending(path: "health-roadmap.json"))
        let engine = try HealthEngine()
        return (try RecordStore(folder: folder, engine: engine, deviceId: "test"), engine)
    }

    /// Caller must hide the returned windows.
    private func settled<V: View>(_ cases: [(view: V, size: CGSize, regular: Bool, style: UIUserInterfaceStyle, category: UIContentSizeCategory)]) throws -> [UIWindow] {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let windows = cases.map { view, size, regular, style, category in
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(origin: .zero, size: size)
            window.overrideUserInterfaceStyle = style
            window.traitOverrides.preferredContentSizeCategory = category
            if regular { window.traitOverrides.horizontalSizeClass = .regular }
            window.rootViewController = UIHostingController(rootView: view)
            window.makeKeyAndVisible()
            return window
        }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 3))
        return windows
    }

    // rgb takes pixel coordinates. Scale is pixels per point, with one byte per channel.
    private struct Drawn {
        let data: Data, stride: Int, step: Int, red: Int, width: Int, height: Int, scale: CGFloat
        init(_ window: UIWindow) throws {
            let format = UIGraphicsImageRendererFormat(for: window.traitCollection)
            format.preferredRange = .standard
            let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            let cg = try XCTUnwrap(image.cgImage)
            data = try XCTUnwrap(cg.dataProvider?.data as Data?)
            (stride, step, width, height, scale) = (cg.bytesPerRow, cg.bitsPerPixel / 8, cg.width, cg.height, image.scale)
            red = cg.bitmapInfo.contains(.byteOrder32Little) ? 2 : 0
        }
        func rgb(_ x: Int, _ y: Int) -> (r: Int, g: Int, b: Int) {
            let i = y * stride + x * step
            return (Int(data[i + red]), Int(data[i + 1]), Int(data[i + 2 - red]))
        }
    }

    func testUploadLabsIsDrawnWhole_US73() throws {
        // Under the crisis range, whose red card stands above the pills (US-73 AC31).
        let (store, engine) = try urgentStore(pressure: (162, 101))
        let cases = looks.flatMap { look in [UIContentSizeCategory.large, largest].map { (look, $0) } }
        let windows = try settled(cases.map { look, category in
            (MyHealthHost.view(store: store, engine: engine), CGSize(width: look.size.width, height: 1400), look.regular, UIUserInterfaceStyle.light, category)
        })
        defer { for window in windows { window.isHidden = true } }
        for ((look, category), window) in zip(cases, windows) {
            let name = "\(look.name) \(category.rawValue)"
            let drawn = try Drawn(window)
            let isRed = { (x: Int, y: Int) in let p = drawn.rgb(x, y); return p.r - max(p.g, p.b) > 80 }
            let isGreen = { (x: Int, y: Int) in let p = drawn.rgb(x, y); return p.g - p.r > 40 && p.g - p.b > 15 }
            let greens = { (y: Int) in (0..<drawn.width).filter { isGreen($0, y) } }
            XCTAssertNil((0..<drawn.height).first { y in (0..<drawn.width).filter { isRed($0, y) }.count > drawn.width / 2 }, "\(name): no banner")
            let isFaint = { (x: Int, y: Int) in let p = drawn.rgb(x, y); return (8...40).contains(p.g - p.r) }
            let pillRow = (0..<drawn.height).map { y in (0..<drawn.width).filter { isFaint($0, y) }.count > drawn.width / 4 }
            let firstPill = try XCTUnwrap(pillRow.firstIndex(of: true), "\(name): the pills")
            var blocks: [ClosedRange<Int>] = []
            for y in firstPill..<drawn.height where !greens(y).isEmpty {
                if let last = blocks.last, last.upperBound == y - 1 { blocks[blocks.count - 1] = last.lowerBound...y } else { blocks.append(y...y) }
            }
            let words = try XCTUnwrap(blocks.first { block in !block.contains { pillRow[$0] } }, "\(name): Upload labs is drawn")
            let (top, bottom) = (words.lowerBound, words.upperBound)
            let left = try XCTUnwrap((top...bottom).compactMap { greens($0).first }.min())
            let stem = left...(left + Int(2 * drawn.scale))
            let drawnDown = (top...bottom).filter { y in stem.contains { isGreen($0, y) } }.count
            XCTAssertGreaterThan(CGFloat(bottom - top) / drawn.scale, 8, "\(name): the words' height")
            XCTAssertGreaterThanOrEqual(Double(drawnDown), 0.6 * Double(bottom - top + 1), "\(name): the U's stem is drawn down \(drawnDown) of \(bottom - top + 1) rows")
        }
    }

    func testMyHealthsFooterEndsAboveTheTabBar_US73() throws {
        let (store, engine) = try urgentStore()
        let tabs = TabView {
            MyHealthHost.view(store: store, engine: engine).tabItem { Label("My health", systemImage: "heart.text.square") }
            Text("Chat").tabItem { Label("Chat", systemImage: "bubble.left.and.text.bubble.right") }
        }
        func all(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(all) }
        let cases = looks.flatMap { look in styles.flatMap { style in [UIContentSizeCategory.large, largest].map { (look, style, $0) } } }
        let names = cases.map { look, style, category in "\(look.name) \(style == .dark ? "dark" : "light") \(category.rawValue)" }
        let windows = try settled(cases.map { look, style, category in (tabs, look.size, look.regular, style, category) })
        defer { for window in windows { window.isHidden = true } }
        let lists = try zip(windows, names).map { window, name in
            try XCTUnwrap(all(window).compactMap { $0 as? UICollectionView }.max { $0.contentSize.height < $1.contentSize.height }, name)
        }
        // Rows drawn on the way down can change the content height.
        var ends = lists.map { _ in -1.0 }
        for _ in 0..<30 {
            let moving = lists.indices.filter { ends[$0] != lists[$0].contentSize.height }
            if moving.isEmpty { break }
            for index in moving {
                let list = lists[index]
                ends[index] = list.contentSize.height
                list.setContentOffset(CGPoint(x: 0, y: ends[index] + list.adjustedContentInset.bottom - list.bounds.height), animated: false)
            }
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.3))
        }
        for (((window, name), list), end) in zip(zip(zip(windows, names), lists), ends) {
            XCTAssertEqual(end, list.contentSize.height, "\(name): the list reached its end")
            let tabBar = try XCTUnwrap(all(window).first { $0 is UITabBar }, "\(name): the tab bar")
            let bar = tabBar.convert(tabBar.bounds, to: window).minY
            // On an iPad the bar can sit at the top. Then the page ends at the safe area.
            let floor = bar > window.bounds.midY ? bar : window.bounds.height - window.safeAreaInsets.bottom
            let drawn = try Drawn(window)
            let floorRow = Int(floor * drawn.scale) - 1
            let words = { (y: Int) in
                let bg = drawn.rgb(1, y)
                return (drawn.width / 10..<drawn.width * 9 / 10).contains { let p = drawn.rgb($0, y); return abs(p.r - bg.r) + abs(p.g - bg.g) + abs(p.b - bg.b) > 150 }
            }
            let last = try XCTUnwrap(stride(from: floorRow, to: floorRow - Int(300 * drawn.scale), by: -1).first(where: words), "\(name): words above the bar")
            let gap = CGFloat(floorRow - last) / drawn.scale
            XCTAssertGreaterThanOrEqual(gap, 12, "\(name): the footer clears the tab bar")
        }
    }
}

@available(iOS 18.0, *)
private struct TruncationProbe: TextRenderer {
    final class Log {
        var drawn = 0, cut = 0, lines = 0
        func reset() { (drawn, cut, lines) = (0, 0, 0) }
    }
    let log = Log()

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        log.drawn += 1
        if layout.isTruncated { log.cut += 1 }
        log.lines = max(log.lines, layout.count)
        for line in layout { context.draw(line) }
    }
}

private struct QuestionHost: View {
    @State var draft: String
    @FocusState private var asking: Bool

    var body: some View {
        QuestionField(draft: $draft, asking: $asking)
    }
}
